import { Router, Response } from "express";
import { Prisma } from "@prisma/client";

import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

import {
  createQueueSchema,
  updateQueueSchema,
  listQueuesSchema,
  queueIdSchema,
} from "../validators/queue.validator";

const router = Router();

router.use(requireAuth);

/**
 * ------------------------------------------------------------
 * AUTHORIZATION HELPERS
 * ------------------------------------------------------------
 */

/**
 * Verify that the authenticated user belongs to the organization
 * that owns the project.
 *
 * Returns the user's organization role when authorized.
 */
async function authorizeProjectAccess(
  projectId: string,
  userId: string,
  requireAdmin = false
) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      orgId: true,
      org: {
        select: {
          members: {
            where: {
              userId,
            },
            select: {
              role: true,
            },
          },
        },
      },
    },
  });

  if (!project) {
    return {
      authorized: false,
      notFound: true,
      role: null,
    };
  }

  const membership = project.org.members[0];

  if (!membership) {
    return {
      authorized: false,
      notFound: false,
      role: null,
    };
  }

  if (
    requireAdmin &&
    membership.role !== "OWNER" &&
    membership.role !== "ADMIN"
  ) {
    return {
      authorized: false,
      notFound: false,
      role: membership.role,
    };
  }

  return {
    authorized: true,
    notFound: false,
    role: membership.role,
  };
}

/**
 * Verify that the authenticated user can access a queue.
 *
 * Queue access is determined through:
 *
 * Queue → Project → Organization → OrgMember → User
 */
async function authorizeQueueAccess(
  queueId: string,
  userId: string,
  requireAdmin = false
) {
  const queue = await prisma.queue.findUnique({
    where: { id: queueId },
    select: {
      id: true,
      projectId: true,
      project: {
        select: {
          orgId: true,
          org: {
            select: {
              members: {
                where: {
                  userId,
                },
                select: {
                  role: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!queue) {
    return {
      authorized: false,
      notFound: true,
      role: null,
    };
  }

  const membership = queue.project.org.members[0];

  if (!membership) {
    return {
      authorized: false,
      notFound: false,
      role: null,
    };
  }

  if (
    requireAdmin &&
    membership.role !== "OWNER" &&
    membership.role !== "ADMIN"
  ) {
    return {
      authorized: false,
      notFound: false,
      role: membership.role,
    };
  }

  return {
    authorized: true,
    notFound: false,
    role: membership.role,
  };
}

/**
 * ------------------------------------------------------------
 * ERROR HANDLING
 * ------------------------------------------------------------
 */

function handlePrismaError(
  err: unknown,
  res: Response,
  defaultMessage: string
) {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    /**
     * P2002 = Unique constraint violation.
     *
     * Queue names are unique within a project:
     * @@unique([projectId, name])
     */
    if (err.code === "P2002") {
      return res.status(409).json({
        error: "A queue with this name already exists in this project",
      });
    }

    /**
     * P2003 = Foreign key constraint violation.
     */
    if (err.code === "P2003") {
      return res.status(400).json({
        error: "Referenced resource does not exist",
      });
    }

    /**
     * P2025 = Required record was not found.
     */
    if (err.code === "P2025") {
      return res.status(404).json({
        error: "Resource not found",
      });
    }
  }

  console.error(err);

  return res.status(500).json({
    error: defaultMessage,
  });
}

/**
 * ------------------------------------------------------------
 * CREATE QUEUE
 * POST /queues
 * ------------------------------------------------------------
 *
 * Authorization:
 * - User must belong to the project's organization.
 * - Only OWNER or ADMIN can create queues.
 */
router.post("/", async (req: AuthRequest, res) => {
  try {
    if (!req.userId) {
      return res.status(401).json({
        error: "Authentication required",
      });
    }

    const validation = createQueueSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

    const {
      name,
      projectId,
      priority,
      concurrencyLimit,
      retryPolicyId,
    } = validation.data;

    const authorization = await authorizeProjectAccess(
      projectId,
      req.userId,
      true
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Project not found",
      });
    }

    if (!authorization.authorized) {
      return res.status(403).json({
        error: "You do not have permission to create queues in this project",
      });
    }

    /**
     * If a retry policy is supplied, verify that it exists.
     */
    if (retryPolicyId) {
      const retryPolicy = await prisma.retryPolicy.findUnique({
        where: {
          id: retryPolicyId,
        },
        select: {
          id: true,
        },
      });

      if (!retryPolicy) {
        return res.status(400).json({
          error: "Retry policy not found",
        });
      }
    }

    const queue = await prisma.queue.create({
      data: {
        name,
        projectId,
        priority,
        concurrencyLimit,
        retryPolicyId,
      },
    });

    return res.status(201).json(queue);
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to create queue"
    );
  }
});

/**
 * ------------------------------------------------------------
 * LIST QUEUES
 * GET /queues?projectId=<projectId>
 * ------------------------------------------------------------
 *
 * Authorization:
 * - User must belong to the project's organization.
 */
router.get("/", async (req: AuthRequest, res) => {
  try {
    if (!req.userId) {
      return res.status(401).json({
        error: "Authentication required",
      });
    }

    const validation = listQueuesSchema.safeParse({
      projectId: req.query.projectId,
    });

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

    const { projectId } = validation.data;

    const authorization = await authorizeProjectAccess(
      projectId,
      req.userId
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Project not found",
      });
    }

    if (!authorization.authorized) {
      return res.status(403).json({
        error: "You do not have access to this project",
      });
    }

    const queues = await prisma.queue.findMany({
      where: {
        projectId,
      },
      orderBy: [
        {
          priority: "desc",
        },
        {
          createdAt: "asc",
        },
      ],
    });

    return res.json(queues);
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to fetch queues"
    );
  }
});

/**
 * ------------------------------------------------------------
 * GET ONE QUEUE
 * GET /queues/:id
 * ------------------------------------------------------------
 *
 * Authorization:
 * - User must belong to the queue's organization.
 */
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    if (!req.userId) {
      return res.status(401).json({
        error: "Authentication required",
      });
    }

    const validation = queueIdSchema.safeParse({
      id: req.params.id,
    });

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

    const { id } = validation.data;

    const authorization = await authorizeQueueAccess(
      id,
      req.userId
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Queue not found",
      });
    }

    if (!authorization.authorized) {
      return res.status(403).json({
        error: "You do not have access to this queue",
      });
    }

    const queue = await prisma.queue.findUnique({
      where: {
        id,
      },
    });

    if (!queue) {
      return res.status(404).json({
        error: "Queue not found",
      });
    }

    const jobCounts = await prisma.job.groupBy({
      by: ["status"],
      where: {
        queueId: queue.id,
      },
      _count: true,
    });

    return res.json({
      ...queue,
      jobCounts,
    });
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to fetch queue"
    );
  }
});

/**
 * ------------------------------------------------------------
 * UPDATE QUEUE CONFIGURATION
 * PATCH /queues/:id
 * ------------------------------------------------------------
 *
 * Authorization:
 * - User must belong to the queue's organization.
 * - Only OWNER or ADMIN can change configuration.
 *
 * Supports:
 * - priority
 * - concurrencyLimit
 * - isPaused
 * - retryPolicyId
 */
router.patch("/:id", async (req: AuthRequest, res) => {
  try {
    if (!req.userId) {
      return res.status(401).json({
        error: "Authentication required",
      });
    }

    const idValidation = queueIdSchema.safeParse({
      id: req.params.id,
    });

    if (!idValidation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: idValidation.error.flatten(),
      });
    }

    const bodyValidation = updateQueueSchema.safeParse(req.body);

    if (!bodyValidation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: bodyValidation.error.flatten(),
      });
    }

    const { id } = idValidation.data;

    const {
      priority,
      concurrencyLimit,
      isPaused,
      retryPolicyId,
    } = bodyValidation.data;

    const authorization = await authorizeQueueAccess(
      id,
      req.userId,
      true
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Queue not found",
      });
    }

    if (!authorization.authorized) {
      return res.status(403).json({
        error: "You do not have permission to update this queue",
      });
    }

    /**
     * Validate retry policy before modifying the queue.
     */
    if (retryPolicyId) {
      const retryPolicy = await prisma.retryPolicy.findUnique({
        where: {
          id: retryPolicyId,
        },
        select: {
          id: true,
        },
      });

      if (!retryPolicy) {
        return res.status(400).json({
          error: "Retry policy not found",
        });
      }
    }

    /**
     * Build configuration update separately from pause/resume.
     *
     * Pause/resume is handled below using an optimistic
     * state condition to avoid silently overwriting another
     * concurrent pause/resume operation.
     */
    const configurationData: Prisma.QueueUpdateInput = {
      ...(priority !== undefined && {
        priority,
      }),

      ...(concurrencyLimit !== undefined && {
        concurrencyLimit,
      }),

      ...(retryPolicyId !== undefined && {
        retryPolicyId,
      }),
    };

    const hasConfigurationChanges =
      Object.keys(configurationData).length > 0;

    let queue;

    if (hasConfigurationChanges && isPaused === undefined) {
      queue = await prisma.queue.update({
        where: {
          id,
        },
        data: configurationData,
      });
    } else if (hasConfigurationChanges && isPaused !== undefined) {
      /**
       * First update normal configuration fields.
       */
      await prisma.queue.update({
        where: {
          id,
        },
        data: configurationData,
      });

      /**
       * Then perform pause/resume as a conditional state
       * transition.
       */
      const currentQueue = await prisma.queue.findUnique({
        where: {
          id,
        },
        select: {
          isPaused: true,
        },
      });

      if (!currentQueue) {
        return res.status(404).json({
          error: "Queue not found",
        });
      }

      if (currentQueue.isPaused !== isPaused) {
        await prisma.queue.updateMany({
          where: {
            id,
            isPaused: currentQueue.isPaused,
          },
          data: {
            isPaused,
          },
        });
      }

      queue = await prisma.queue.findUnique({
        where: {
          id,
        },
      });
    } else if (isPaused !== undefined) {
      /**
       * Pause/resume only.
       *
       * Read current state first, then conditionally update it.
       */
      const currentQueue = await prisma.queue.findUnique({
        where: {
          id,
        },
          select: {
          isPaused: true,
        },
      });

      if (!currentQueue) {
        return res.status(404).json({
          error: "Queue not found",
        });
      }

      /**
       * If another request already put the queue in the
       * requested state, this becomes a harmless idempotent
       * operation.
       */
      if (currentQueue.isPaused !== isPaused) {
        const result = await prisma.queue.updateMany({
          where: {
            id,
            isPaused: currentQueue.isPaused,
          },
          data: {
            isPaused,
          },
        });

        /**
         * count === 0 means another concurrent request changed
         * the state between our read and update.
         *
         * We return the latest state instead of overwriting it.
         */
        if (result.count === 0) {
          queue = await prisma.queue.findUnique({
            where: {
              id,
            },
          });
        }
      }

      if (!queue) {
        queue = await prisma.queue.findUnique({
          where: {
            id,
          },
        });
      }
    }

    return res.json(queue);
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to update queue"
    );
  }
});

/**
 * ------------------------------------------------------------
 * QUEUE METRICS
 * GET /queues/:id/metrics
 * ------------------------------------------------------------
 *
 * Authorization:
 * - User must belong to the queue's organization.
 */
router.get("/:id/metrics", async (req: AuthRequest, res) => {
  try {
    if (!req.userId) {
      return res.status(401).json({
        error: "Authentication required",
      });
    }

    const validation = queueIdSchema.safeParse({
      id: req.params.id,
    });

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

    const { id } = validation.data;

    const authorization = await authorizeQueueAccess(
      id,
      req.userId
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Queue not found",
      });
    }

    if (!authorization.authorized) {
      return res.status(403).json({
        error: "You do not have access to this queue",
      });
    }

    const statusCounts = await prisma.job.groupBy({
      by: ["status"],
      where: {
        queueId: id,
      },
      _count: true,
    });

    const completedJobs = await prisma.job.findMany({
      where: {
        queueId: id,
        status: "COMPLETED",
      },
      select: {
        createdAt: true,
        completedAt: true,
      },
    });

    const completedDurations = completedJobs
      .filter((job) => job.completedAt !== null)
      .map(
        (job) =>
          job.completedAt!.getTime() -
          job.createdAt.getTime()
      );

    const avgDurationMs =
      completedDurations.length > 0
        ? completedDurations.reduce(
            (sum, duration) => sum + duration,
            0
          ) / completedDurations.length
        : 0;

    const total = statusCounts.reduce(
      (sum, status) => sum + status._count,
      0
    );

    const completed =
      statusCounts.find(
        (status) => status.status === "COMPLETED"
      )?._count ?? 0;

    const failed =
      statusCounts.find(
        (status) => status.status === "DEAD_LETTERED"
      )?._count ?? 0;

    return res.json({
      queueId: id,
      totalJobs: total,
      statusBreakdown: statusCounts,
      successRate:
        total > 0
          ? `${((completed / total) * 100).toFixed(1)}%`
          : "N/A",
      failureRate:
        total > 0
          ? `${((failed / total) * 100).toFixed(1)}%`
          : "N/A",
      avgDurationMs: Math.round(avgDurationMs),
    });
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to fetch metrics"
    );
  }
});

export default router;