import { Router, Response } from "express";
import { Prisma } from "@prisma/client";

import prisma from "../db/prisma";
import {
  requireAuth,
  AuthRequest,
} from "../middleware/auth.middleware";

import {
  createScheduledJobSchema,
  listScheduledJobsSchema,
  scheduledJobIdSchema,
} from "../validators/scheduled-job.validator";

const router = Router();

router.use(requireAuth);

/**
 * Check whether the authenticated user belongs to the
 * organization that owns the queue.
 *
 * Relationship:
 *
 * User
 *   ↓
 * OrgMember
 *   ↓
 * Organization
 *   ↓
 * Project
 *   ↓
 * Queue
 */
async function authorizeQueueAccess(
  queueId: string,
  userId: string
): Promise<{
  allowed: boolean;
  notFound: boolean;
}> {
  const queue = await prisma.queue.findUnique({
    where: { id: queueId },
    select: {
      id: true,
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
  });

  if (!queue) {
    return {
      allowed: false,
      notFound: true,
    };
  }

  return {
    allowed: queue.project.org.members.length > 0,
    notFound: false,
  };
}

/**
 * Convert Prisma errors into appropriate HTTP responses.
 */
function handlePrismaError(
  err: unknown,
  res: Response,
  defaultMessage: string
) {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case "P2003":
        return res.status(400).json({
          error: "Referenced resource does not exist",
        });

      case "P2025":
        return res.status(404).json({
          error: "Scheduled job not found",
        });

      default:
        break;
    }
  }

  console.error(err);

  return res.status(500).json({
    error: defaultMessage,
  });
}

/**
 * CREATE a recurring job definition
 *
 * POST /scheduled-jobs
 */
router.post("/", async (req: AuthRequest, res) => {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const validation = createScheduledJobSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

   const {
  queueId,
  name,
  cronExpression,
  payloadTemplate,
} = validation.data;


const prismaPayloadTemplate =
  payloadTemplate as Prisma.InputJsonValue;
    /**
     * Verify that the authenticated user has access
     * to the queue.
     */
    const authorization = await authorizeQueueAccess(
      queueId,
      userId
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Queue not found",
      });
    }

    if (!authorization.allowed) {
      return res.status(403).json({
        error: "You do not have access to this queue",
      });
    }

    /**
     * Do not blindly create a scheduled job with a
     * potentially invalid nextRunAt.
     *
     * The scheduler can calculate the first execution
     * time when it processes this definition.
     */
    const scheduledJob = await prisma.scheduledJob.create({
      data: {
        queueId,
        name,
        cronExpression,
        payloadTemplate: prismaPayloadTemplate,
        nextRunAt: new Date(),
      },
    });

    return res.status(201).json(scheduledJob);
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to create scheduled job"
    );
  }
});

/**
 * LIST scheduled jobs in a queue
 *
 * GET /scheduled-jobs?queueId=<queueId>
 */
router.get("/", async (req: AuthRequest, res) => {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const validation = listScheduledJobsSchema.safeParse({
      queueId: req.query.queueId,
    });

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

    const { queueId } = validation.data;

    /**
     * Authorization is performed before returning any
     * scheduled jobs. This prevents a user from reading
     * another organization's scheduled jobs.
     */
    const authorization = await authorizeQueueAccess(
      queueId,
      userId
    );

    if (authorization.notFound) {
      return res.status(404).json({
        error: "Queue not found",
      });
    }

    if (!authorization.allowed) {
      return res.status(403).json({
        error: "You do not have access to this queue",
      });
    }

    const scheduledJobs =
      await prisma.scheduledJob.findMany({
        where: {
          queueId,
        },
        orderBy: {
          createdAt: "desc",
        },
      });

    return res.json(scheduledJobs);
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to fetch scheduled jobs"
    );
  }
});

/**
 * GET a single scheduled job
 *
 * GET /scheduled-jobs/:id
 */
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const idValidation = scheduledJobIdSchema.safeParse(
      req.params
    );

    if (!idValidation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: idValidation.error.flatten(),
      });
    }

    const { id } = idValidation.data;

    const scheduledJob =
      await prisma.scheduledJob.findUnique({
        where: {
          id,
        },
        include: {
          queue: {
            select: {
              id: true,
              name: true,
              project: {
                select: {
                  id: true,
                  name: true,
                  orgId: true,
                },
              },
            },
          },
        },
      });

    if (!scheduledJob) {
      return res.status(404).json({
        error: "Scheduled job not found",
      });
    }

    const authorization = await authorizeQueueAccess(
      scheduledJob.queueId,
      userId
    );

    if (!authorization.allowed) {
      return res.status(403).json({
        error: "You do not have access to this scheduled job",
      });
    }

    return res.json(scheduledJob);
  } catch (err) {
    return handlePrismaError(
      err,
      res,
      "Failed to fetch scheduled job"
    );
  }
});

export default router;