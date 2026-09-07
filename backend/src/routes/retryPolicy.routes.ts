import { Router, Response } from "express";
import { Prisma } from "@prisma/client";

import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

import {
  createRetryPolicySchema,
  updateRetryPolicySchema,
  retryPolicyIdSchema,
} from "../validators/retry-policy.validator";

const router = Router();

router.use(requireAuth);

/*
 * -------------------------------------------------------
 * AUTHORIZATION HELPER
 * -------------------------------------------------------
 *
 * A retry policy is accessible through the queues that use it.
 *
 * Relationship:
 *
 * Organization
 *      ↓
 * Project
 *      ↓
 * Queue
 *      ↓
 * RetryPolicy
 *
 * We check whether the authenticated user is a member
 * of an organization that owns a project containing
 * a queue using this retry policy.
 */
async function authorizeRetryPolicyAccess(
  retryPolicyId: string,
  userId: string
): Promise<boolean> {
  const retryPolicy = await prisma.retryPolicy.findUnique({
    where: {
      id: retryPolicyId,
    },
    include: {
      queues: {
        include: {
          project: {
            include: {
              org: {
                include: {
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

  if (!retryPolicy) {
    return false;
  }

  return retryPolicy.queues.some(
    (queue) => queue.project.org.members.length > 0
  );
}

/*
 * -------------------------------------------------------
 * PRISMA ERROR HANDLER
 * -------------------------------------------------------
 */

function handlePrismaError(
  error: unknown,
  res: Response,
  message: string
) {
  console.error(error);

  if (
    error instanceof Prisma.PrismaClientKnownRequestError
  ) {
    if (error.code === "P2025") {
      return res.status(404).json({
        error: "Retry policy not found",
      });
    }
  }

  return res.status(500).json({
    error: message,
  });
}

/*
 * -------------------------------------------------------
 * CREATE RETRY POLICY
 * -------------------------------------------------------
 *
 * POST /retry-policies
 *
 * Creates a retry policy.
 */
router.post("/", async (req: AuthRequest, res) => {
  try {
    const validation = createRetryPolicySchema.safeParse(
      req.body
    );

    if (!validation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: validation.error.flatten(),
      });
    }

    const retryPolicy = await prisma.retryPolicy.create({
      data: validation.data,
    });

    return res.status(201).json(retryPolicy);
  } catch (error) {
    return handlePrismaError(
      error,
      res,
      "Failed to create retry policy"
    );
  }
});

/*
 * -------------------------------------------------------
 * LIST RETRY POLICIES
 * -------------------------------------------------------
 *
 * GET /retry-policies
 *
 * Returns retry policies that are connected to queues
 * belonging to organizations where the current user
 * is a member.
 */
router.get("/", async (req: AuthRequest, res) => {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const retryPolicies =
      await prisma.retryPolicy.findMany({
        where: {
          queues: {
            some: {
              project: {
                org: {
                  members: {
                    some: {
                      userId,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: {
          createdAt: "desc",
        },
      });

    return res.json(retryPolicies);
  } catch (error) {
    return handlePrismaError(
      error,
      res,
      "Failed to fetch retry policies"
    );
  }
});

/*
 * -------------------------------------------------------
 * GET SINGLE RETRY POLICY
 * -------------------------------------------------------
 *
 * GET /retry-policies/:id
 */
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const idValidation = retryPolicyIdSchema.safeParse(
      req.params
    );

    if (!idValidation.success) {
      return res.status(400).json({
        error: "Invalid retry policy id",
        details: idValidation.error.flatten(),
      });
    }

    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const { id } = idValidation.data;

    const hasAccess =
      await authorizeRetryPolicyAccess(id, userId);

    if (!hasAccess) {
      return res.status(404).json({
        error: "Retry policy not found",
      });
    }

    const retryPolicy =
      await prisma.retryPolicy.findUnique({
        where: {
          id,
        },
        include: {
          queues: {
            select: {
              id: true,
              name: true,
              projectId: true,
            },
          },
        },
      });

    if (!retryPolicy) {
      return res.status(404).json({
        error: "Retry policy not found",
      });
    }

    return res.json(retryPolicy);
  } catch (error) {
    return handlePrismaError(
      error,
      res,
      "Failed to fetch retry policy"
    );
  }
});

/*
 * -------------------------------------------------------
 * UPDATE RETRY POLICY
 * -------------------------------------------------------
 *
 * PATCH /retry-policies/:id
 */
router.patch("/:id", async (req: AuthRequest, res) => {
  try {
    const idValidation = retryPolicyIdSchema.safeParse(
      req.params
    );

    if (!idValidation.success) {
      return res.status(400).json({
        error: "Invalid retry policy id",
        details: idValidation.error.flatten(),
      });
    }

    const bodyValidation =
      updateRetryPolicySchema.safeParse(req.body);

    if (!bodyValidation.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: bodyValidation.error.flatten(),
      });
    }

    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const { id } = idValidation.data;

    const hasAccess =
      await authorizeRetryPolicyAccess(id, userId);

    if (!hasAccess) {
      return res.status(404).json({
        error: "Retry policy not found",
      });
    }

    const retryPolicy =
      await prisma.retryPolicy.update({
        where: {
          id,
        },
        data: bodyValidation.data,
      });

    return res.json(retryPolicy);
  } catch (error) {
    return handlePrismaError(
      error,
      res,
      "Failed to update retry policy"
    );
  }
});

/*
 * -------------------------------------------------------
 * DELETE RETRY POLICY
 * -------------------------------------------------------
 *
 * DELETE /retry-policies/:id
 */
router.delete("/:id", async (req: AuthRequest, res) => {
  try {
    const idValidation = retryPolicyIdSchema.safeParse(
      req.params
    );

    if (!idValidation.success) {
      return res.status(400).json({
        error: "Invalid retry policy id",
        details: idValidation.error.flatten(),
      });
    }

    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        error: "Unauthorized",
      });
    }

    const { id } = idValidation.data;

    const hasAccess =
      await authorizeRetryPolicyAccess(id, userId);

    if (!hasAccess) {
      return res.status(404).json({
        error: "Retry policy not found",
      });
    }

    await prisma.retryPolicy.delete({
      where: {
        id,
      },
    });

    return res.status(204).send();
  } catch (error) {
    return handlePrismaError(
      error,
      res,
      "Failed to delete retry policy"
    );
  }
});

export default router;