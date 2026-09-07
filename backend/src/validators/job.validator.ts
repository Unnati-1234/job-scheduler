import { z } from "zod";

export const createJobSchema = z.object({
  queueId: z.string().uuid("queueId must be a valid UUID"),

  type: z.enum([
    "IMMEDIATE",
    "DELAYED",
    "SCHEDULED",
    "RECURRING",
    "BATCH",
  ]),

  payload: z.unknown(),

  priority: z
    .number()
    .int("priority must be an integer")
    .optional(),

  delaySeconds: z
    .number()
    .int("delaySeconds must be an integer")
    .min(0, "delaySeconds cannot be negative")
    .optional(),

  maxAttempts: z
    .number()
    .int("maxAttempts must be an integer")
    .min(1, "maxAttempts must be at least 1")
    .optional(),

  idempotencyKey: z
    .string()
    .trim()
    .min(1, "idempotencyKey cannot be empty")
    .max(255, "idempotencyKey must be at most 255 characters")
    .optional(),

  /**
   * Optional jobs that must complete before this job
   * becomes eligible for worker execution.
   */
  dependsOnJobIds: z
    .array(z.string().uuid("Dependency job id must be a valid UUID"))
    .max(50, "A job can have at most 50 dependencies")
    .optional(),
});

export const listJobsSchema = z.object({
  queueId: z.string().uuid("queueId must be a valid UUID"),

  status: z
    .enum([
      "QUEUED",
      "SCHEDULED",
      "CLAIMED",
      "RUNNING",
      "COMPLETED",
      "FAILED",
      "RETRYING",
      "DEAD_LETTERED",
      "CANCELLED",
    ])
    .optional(),

  page: z.coerce
    .number()
    .int()
    .min(1)
    .default(1),

  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(10),
});