import { Router, Response } from "express";

import prisma from "../db/prisma";

import {
  AuthRequest,
  requireAuth,
} from "../middleware/auth.middleware";

import { validate } from "../middleware/validate.middleware";

import {
  createJobSchema,
  listJobsSchema,
} from "../validators/job.validator";

const router = Router();

/**
 * All job routes require authentication.
 */
router.use(requireAuth);

/**
 * Check whether a user is a member of the organization
 * that owns the queue.
 */
async function userCanAccessQueue(
  userId: string,
  queueId: string
): Promise<boolean> {
  const queue = await prisma.queue.findUnique({
    where: {
      id: queueId,
    },
    include: {
      project: {
        include: {
          org: {
            include: {
              members: {
                where: {
                  userId,
                },
              },
            },
          },
        },
      },
    },
  });

  return Boolean(queue?.project?.org?.members?.length);
}

/**
 * ============================================================
 * CREATE JOB
 * ============================================================
 *
 * POST /jobs
 */
router.post(
  "/",
  validate(createJobSchema),
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const {
        queueId,
        type,
        payload,
        priority,
        delaySeconds,
        maxAttempts,
        idempotencyKey,
        dependsOnJobIds,
      } = req.body;

      /**
       * User must belong to the organization
       * that owns the queue.
       */
      const hasAccess = await userCanAccessQueue(
        req.userId,
        queueId
      );

      if (!hasAccess) {
        return res.status(403).json({
          message: "You do not have access to this queue",
        });
      }

      /**
       * ========================================================
       * IDEMPOTENCY CHECK
       * ========================================================
       */
      if (idempotencyKey) {
        const existingJob = await prisma.job.findUnique({
          where: {
            queueId_idempotencyKey: {
              queueId,
              idempotencyKey,
            },
          },
        });

        if (existingJob) {
          return res.status(200).json({
            message: "Job already exists",
            job: existingJob,
          });
        }
      }

      /**
       * Remove duplicate dependency IDs.
       *
       * Example:
       *
       * [A, A, B]
       *
       * becomes:
       *
       * [A, B]
       */
      const dependencyIds = [
        ...new Set<string>(dependsOnJobIds ?? []),
      ];

      /**
       * A job cannot depend on itself.
       */
      if (dependencyIds.includes("__NEW_JOB__")) {
        return res.status(400).json({
          message: "A job cannot depend on itself",
        });
      }

      /**
       * ========================================================
       * VALIDATE DEPENDENCIES
       * ========================================================
       *
       * Every dependency must:
       *
       * 1. Exist
       * 2. Belong to the same queue
       * 3. Be accessible to the authenticated user
       */
      if (dependencyIds.length > 0) {
        const dependencyJobs =
          await prisma.job.findMany({
            where: {
              id: {
                in: dependencyIds,
              },
            },
            select: {
              id: true,
              queueId: true,
            },
          });

        if (
          dependencyJobs.length !== dependencyIds.length
        ) {
          return res.status(400).json({
            message:
              "One or more dependency jobs do not exist",
          });
        }

        const hasInvalidQueue =
          dependencyJobs.some(
            (dependencyJob) =>
              dependencyJob.queueId !== queueId
          );

        if (hasInvalidQueue) {
          return res.status(400).json({
            message:
              "All dependency jobs must belong to the same queue",
          });
        }
      }

      /**
       * Calculate when the job should become executable.
       */
      let scheduledAt = new Date();

      if (
        type === "DELAYED" &&
        delaySeconds !== undefined
      ) {
        scheduledAt = new Date(
          Date.now() + delaySeconds * 1000
        );
      }

      /**
       * ========================================================
       * CREATE JOB + DEPENDENCIES ATOMICALLY
       * ========================================================
       *
       * The job and its dependency records are created
       * inside one database transaction.
       *
       * If dependency creation fails, the job creation is
       * rolled back too.
       */
      try {
        const job = await prisma.$transaction(
          async (tx) => {
            const createdJob = await tx.job.create({
              data: {
                queueId,
                type,
                payload,
                priority: priority ?? 0,
                maxAttempts: maxAttempts ?? 5,
                idempotencyKey:
                  idempotencyKey || null,
                scheduledAt,
                status: "QUEUED",
              },
            });

            /**
             * Create dependency edges.
             *
             * createdJob depends on each dependency job.
             */
            if (dependencyIds.length > 0) {
              await tx.jobDependency.createMany({
                data: dependencyIds.map(
                  (dependsOnJobId) => ({
                    jobId: createdJob.id,
                    dependsOnJobId,
                  })
                ),
              });
            }

            return createdJob;
          }
        );

        /**
         * Fetch the complete job including dependencies
         * for the response.
         */
        const createdJobWithDependencies =
          await prisma.job.findUnique({
            where: {
              id: job.id,
            },
            include: {
              dependencies: {
                include: {
                  dependsOnJob: {
                    select: {
                      id: true,
                      type: true,
                      status: true,
                    },
                  },
                },
              },
            },
          });

        return res.status(201).json({
          message: "Job created successfully",
          job: createdJobWithDependencies,
        });
      } catch (error: any) {
        /**
         * P2002 means a unique constraint was violated.
         *
         * This protects against two identical requests arriving
         * concurrently with the same idempotency key.
         */
        if (
          error?.code === "P2002" &&
          idempotencyKey
        ) {
          const existingJob =
            await prisma.job.findUnique({
              where: {
                queueId_idempotencyKey: {
                  queueId,
                  idempotencyKey,
                },
              },
            });

          if (existingJob) {
            return res.status(200).json({
              message: "Job already exists",
              job: existingJob,
            });
          }
        }

        throw error;
      }
    } catch (error) {
      console.error("Create job error:", error);

      return res.status(500).json({
        message: "Failed to create job",
      });
    }
  }
);

/**
 * ============================================================
 * LIST JOBS
 * ============================================================
 *
 * GET /jobs
 */
router.get(
  "/",
  validate(listJobsSchema, "query"),
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const {
        queueId,
        status,
        page,
        pageSize,
      } = req.query as unknown as {
        queueId: string;
        status?: string;
        page: number;
        pageSize: number;
      };

      const hasAccess = await userCanAccessQueue(
        req.userId,
        queueId
      );

      if (!hasAccess) {
        return res.status(403).json({
          message: "You do not have access to this queue",
        });
      }

      const skip = (page - 1) * pageSize;

      const where: any = {
        queueId,
      };

      if (status) {
        where.status = status;
      }

      const [jobs, total] = await Promise.all([
        prisma.job.findMany({
          where,
          orderBy: [
            {
              priority: "desc",
            },
            {
              scheduledAt: "asc",
            },
            {
              createdAt: "asc",
            },
          ],
          skip,
          take: pageSize,
          include: {
            executions: {
              orderBy: {
                startedAt: "desc",
              },
            },

            dependencies: {
              include: {
                dependsOnJob: {
                  select: {
                    id: true,
                    type: true,
                    status: true,
                  },
                },
              },
            },

            dependents: {
              include: {
                job: {
                  select: {
                    id: true,
                    type: true,
                    status: true,
                  },
                },
              },
            },

            queue: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        }),

        prisma.job.count({
          where,
        }),
      ]);

      return res.status(200).json({
        jobs,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(
            total / pageSize
          ),
        },
      });
    } catch (error) {
      console.error("List jobs error:", error);

      return res.status(500).json({
        message: "Failed to fetch jobs",
      });
    }
  }
);

/**
 * ============================================================
 * CANCEL JOB
 * ============================================================
 *
 * POST /jobs/:id/cancel
 */
router.post(
  "/:id/cancel",
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const jobId = req.params.id as string;

      const job = await prisma.job.findUnique({
        where: {
          id: jobId,
        },
        include: {
          queue: {
            include: {
              project: {
                include: {
                  org: {
                    include: {
                      members: {
                        where: {
                          userId: req.userId,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (
        !job ||
        !job.queue.project.org.members.length
      ) {
        return res.status(404).json({
          message: "Job not found",
        });
      }

      if (
        job.status !== "QUEUED" &&
        job.status !== "SCHEDULED"
      ) {
        return res.status(409).json({
          message:
            `Job cannot be cancelled because its current status is ${job.status}`,
        });
      }

      /**
       * Atomic cancellation.
       */
      const result = await prisma.job.updateMany({
        where: {
          id: jobId,
          status: {
            in: ["QUEUED", "SCHEDULED"],
          },
        },
        data: {
          status: "CANCELLED",
          workerId: null,
        },
      });

      if (result.count === 0) {
        return res.status(409).json({
          message:
            "Job could not be cancelled because its status changed",
        });
      }

      const cancelledJob =
        await prisma.job.findUnique({
          where: {
            id: jobId,
          },
        });

      return res.status(200).json({
        message: "Job cancelled successfully",
        job: cancelledJob,
      });
    } catch (error) {
      console.error("Cancel job error:", error);

      return res.status(500).json({
        message: "Failed to cancel job",
      });
    }
  }
);

/**
 * ============================================================
 * GET SINGLE JOB
 * ============================================================
 *
 * GET /jobs/:id
 */
router.get(
  "/:id",
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const jobId = req.params.id as string;

      const job = await prisma.job.findUnique({
        where: {
          id: jobId,
        },
        include: {
          queue: {
            include: {
              project: {
                include: {
                  org: {
                    include: {
                      members: {
                        where: {
                          userId: req.userId,
                        },
                      },
                    },
                  },
                },
              },
            },
          },

          executions: {
            orderBy: {
              startedAt: "desc",
            },
          },

          logs: {
            orderBy: {
              createdAt: "desc",
            },
          },

          dependencies: {
            include: {
              dependsOnJob: {
                select: {
                  id: true,
                  type: true,
                  status: true,
                  scheduledAt: true,
                  completedAt: true,
                },
              },
            },
          },

          dependents: {
            include: {
              job: {
                select: {
                  id: true,
                  type: true,
                  status: true,
                  scheduledAt: true,
                  completedAt: true,
                },
              },
            },
          },
        },
      });

      if (
        !job ||
        !job.queue.project.org.members.length
      ) {
        return res.status(404).json({
          message: "Job not found",
        });
      }

      return res.status(200).json({
        job,
      });
    } catch (error) {
      console.error("Get job error:", error);

      return res.status(500).json({
        message: "Failed to fetch job",
      });
    }
  }
);

export default router;