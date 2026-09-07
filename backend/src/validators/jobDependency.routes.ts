import { Router, Response } from "express";
import { Prisma } from "@prisma/client";

import prisma from "../db/prisma";

import {
  AuthRequest,
  requireAuth,
} from "../middleware/auth.middleware";

import { validate } from "../middleware/validate.middleware";

import {
  createJobDependencySchema,
  jobDependencyJobIdSchema,
  jobDependencyIdSchema,
} from "../validators/job-dependency.validator";

const router = Router();

router.use(requireAuth);

/**
 * ============================================================
 * CHECK JOB ACCESS
 * ============================================================
 *
 * A user can work with a job dependency only when the user
 * belongs to the organization that owns the job's queue.
 */
async function userCanAccessJob(
  userId: string,
  jobId: string
): Promise<boolean> {
  const job = await prisma.job.findUnique({
    where: {
      id: jobId,
    },
    select: {
      queue: {
        select: {
          project: {
            select: {
              org: {
                select: {
                  members: {
                    where: {
                      userId,
                    },
                    select: {
                      id: true,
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

  return Boolean(
    job?.queue?.project?.org?.members?.length
  );
}

/**
 * ============================================================
 * CREATE DEPENDENCY
 * ============================================================
 *
 * POST /job-dependencies
 *
 * Body:
 *
 * {
 *   "jobId": "job-B",
 *   "dependsOnJobId": "job-A"
 * }
 *
 * Meaning:
 *
 * A must complete before B can execute.
 */
router.post(
  "/",
  validate(createJobDependencySchema),
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const {
        jobId,
        dependsOnJobId,
      } = req.body;

      /**
       * --------------------------------------------------------
       * AUTHORIZATION
       * --------------------------------------------------------
       *
       * The user must have access to both jobs.
       */
      const [
        canAccessJob,
        canAccessDependency,
      ] = await Promise.all([
        userCanAccessJob(
          req.userId,
          jobId
        ),
        userCanAccessJob(
          req.userId,
          dependsOnJobId
        ),
      ]);

      if (
        !canAccessJob ||
        !canAccessDependency
      ) {
        return res.status(404).json({
          message: "Job not found",
        });
      }

      /**
       * --------------------------------------------------------
       * FETCH BOTH JOBS
       * --------------------------------------------------------
       */
      const [
        job,
        dependencyJob,
      ] = await Promise.all([
        prisma.job.findUnique({
          where: {
            id: jobId,
          },
          select: {
            id: true,
            queueId: true,
            status: true,
          },
        }),

        prisma.job.findUnique({
          where: {
            id: dependsOnJobId,
          },
          select: {
            id: true,
            queueId: true,
            status: true,
          },
        }),
      ]);

      if (!job || !dependencyJob) {
        return res.status(404).json({
          message: "Job not found",
        });
      }

      /**
       * --------------------------------------------------------
       * SAME QUEUE CHECK
       * --------------------------------------------------------
       *
       * For the current scheduler architecture, dependencies
       * are restricted to jobs in the same queue.
       *
       * This keeps concurrency, authorization and scheduling
       * semantics predictable.
       */
      if (
        job.queueId !== dependencyJob.queueId
      ) {
        return res.status(409).json({
          message:
            "Job dependencies must belong to the same queue",
        });
      }

      /**
       * --------------------------------------------------------
       * CHECK DUPLICATE
       * --------------------------------------------------------
       */
      const existingDependency =
        await prisma.jobDependency.findUnique({
          where: {
            jobId_dependsOnJobId: {
              jobId,
              dependsOnJobId,
            },
          },
        });

      if (existingDependency) {
        return res.status(409).json({
          message:
            "This job dependency already exists",
          dependency:
            existingDependency,
        });
      }

      /**
       * --------------------------------------------------------
       * CYCLE DETECTION
       * --------------------------------------------------------
       *
       * We are adding:
       *
       * dependsOnJob -> job
       *
       * Therefore we must ensure that the dependency graph
       * does not already contain a path from job -> dependsOnJob.
       *
       * Example:
       *
       * A -> B
       * B -> C
       *
       * If we now try:
       *
       * C -> A
       *
       * it would create:
       *
       * A -> B -> C -> A
       *
       * which is an invalid dependency cycle.
       *
       * We perform a graph traversal through existing
       * JobDependency records.
       */
      const visited = new Set<string>();

      async function hasPath(
        currentJobId: string,
        targetJobId: string
      ): Promise<boolean> {
        if (
          currentJobId === targetJobId
        ) {
          return true;
        }

        if (
          visited.has(currentJobId)
        ) {
          return false;
        }

        visited.add(currentJobId);

        const dependencies =
          await prisma.jobDependency.findMany({
            where: {
              jobId: currentJobId,
            },
            select: {
              dependsOnJobId: true,
            },
          });

        for (
          const dependency of dependencies
        ) {
          if (
            await hasPath(
              dependency.dependsOnJobId,
              targetJobId
            )
          ) {
            return true;
          }
        }

        return false;
      }

      /**
       * If there is already a path:
       *
       * job -> ... -> dependsOnJob
       *
       * adding:
       *
       * dependsOnJob -> job
       *
       * would create a cycle.
       */
      const wouldCreateCycle =
        await hasPath(
          jobId,
          dependsOnJobId
        );

      if (wouldCreateCycle) {
        return res.status(409).json({
          message:
            "This dependency would create a cycle",
        });
      }

      /**
       * --------------------------------------------------------
       * CREATE DEPENDENCY
       * --------------------------------------------------------
       */
      const dependency =
        await prisma.jobDependency.create({
          data: {
            jobId,
            dependsOnJobId,
          },
          include: {
            job: {
              select: {
                id: true,
                status: true,
                queueId: true,
              },
            },
            dependsOnJob: {
              select: {
                id: true,
                status: true,
                queueId: true,
              },
            },
          },
        });

      return res.status(201).json({
        message:
          "Job dependency created successfully",
        dependency,
      });
    } catch (error) {
      console.error(
        "Create job dependency error:",
        error
      );

      /**
       * Prisma duplicate protection.
       *
       * Even though we perform an application-level
       * duplicate check, concurrent requests can still race.
       *
       * The database unique constraint is the final protection.
       */
      if (
        error instanceof
        Prisma.PrismaClientKnownRequestError
      ) {
        if (error.code === "P2002") {
          return res.status(409).json({
            message:
              "This job dependency already exists",
          });
        }
      }

      return res.status(500).json({
        message:
          "Failed to create job dependency",
      });
    }
  }
);

/**
 * ============================================================
 * LIST DEPENDENCIES
 * ============================================================
 *
 * GET /job-dependencies/job/:jobId
 *
 * Returns all jobs that the specified job depends on.
 */
router.get(
  "/job/:jobId",
  validate(
    jobDependencyJobIdSchema,
    "params"
  ),
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const {
        jobId,
      } = req.params as {
        jobId: string;
      };

      const hasAccess =
        await userCanAccessJob(
          req.userId,
          jobId
        );

      if (!hasAccess) {
        return res.status(404).json({
          message: "Job not found",
        });
      }

      const dependencies =
        await prisma.jobDependency.findMany({
          where: {
            jobId,
          },
          orderBy: {
            createdAt: "asc",
          },
          include: {
            dependsOnJob: {
              select: {
                id: true,
                type: true,
                status: true,
                queueId: true,
                scheduledAt: true,
                completedAt: true,
              },
            },
          },
        });

      return res.status(200).json({
        jobId,
        dependencies,
      });
    } catch (error) {
      console.error(
        "List job dependencies error:",
        error
      );

      return res.status(500).json({
        message:
          "Failed to fetch job dependencies",
      });
    }
  }
);

/**
 * ============================================================
 * DELETE DEPENDENCY
 * ============================================================
 *
 * DELETE /job-dependencies/:id
 */
router.delete(
  "/:id",
  validate(
    jobDependencyIdSchema,
    "params"
  ),
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.userId) {
        return res.status(401).json({
          message: "Unauthorized",
        });
      }

      const {
        id,
      } = req.params as {
        id: string;
      };

      /**
       * Find dependency together with the job so that
       * authorization can be checked.
       */
      const dependency =
        await prisma.jobDependency.findUnique({
          where: {
            id,
          },
          include: {
            job: {
              select: {
                id: true,
              },
            },
          },
        });

      if (!dependency) {
        return res.status(404).json({
          message:
            "Job dependency not found",
        });
      }

      const hasAccess =
        await userCanAccessJob(
          req.userId,
          dependency.job.id
        );

      if (!hasAccess) {
        return res.status(404).json({
          message:
            "Job dependency not found",
        });
      }

      await prisma.jobDependency.delete({
        where: {
          id,
        },
      });

      return res.status(204).send();
    } catch (error) {
      console.error(
        "Delete job dependency error:",
        error
      );

      return res.status(500).json({
        message:
          "Failed to delete job dependency",
      });
    }
  }
);

export default router;