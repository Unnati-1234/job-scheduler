import { z } from "zod";

/**
 * Validation for creating a queue.
 *
 * Defaults are intentionally handled here so that the route
 * receives a predictable, validated object.
 */
export const createQueueSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Queue name is required")
    .max(100, "Queue name must be at most 100 characters"),

  projectId: z
    .string()
    .uuid("projectId must be a valid UUID"),

  priority: z
    .number()
    .int("priority must be an integer")
    .min(0, "priority cannot be negative")
    .max(100, "priority cannot exceed 100")
    .default(0),

  concurrencyLimit: z
    .number()
    .int("concurrencyLimit must be an integer")
    .min(1, "concurrencyLimit must be at least 1")
    .max(1000, "concurrencyLimit cannot exceed 1000")
    .default(5),

  retryPolicyId: z
    .string()
    .uuid("retryPolicyId must be a valid UUID")
    .nullable()
    .optional()
    .default(null),
});

/**
 * Validation for updating queue configuration.
 *
 * At least one field must be supplied.
 */
export const updateQueueSchema = z
  .object({
    priority: z
      .number()
      .int("priority must be an integer")
      .min(0, "priority cannot be negative")
      .max(100, "priority cannot exceed 100")
      .optional(),

    concurrencyLimit: z
      .number()
      .int("concurrencyLimit must be an integer")
      .min(1, "concurrencyLimit must be at least 1")
      .max(1000, "concurrencyLimit cannot exceed 1000")
      .optional(),

    isPaused: z.boolean().optional(),

    retryPolicyId: z
      .string()
      .uuid("retryPolicyId must be a valid UUID")
      .nullable()
      .optional(),
  })
  .refine(
    (data) =>
      data.priority !== undefined ||
      data.concurrencyLimit !== undefined ||
      data.isPaused !== undefined ||
      data.retryPolicyId !== undefined,
    {
      message: "At least one queue configuration field is required",
    }
  );

/**
 * Validation for listing queues.
 */
export const listQueuesSchema = z.object({
  projectId: z
    .string()
    .uuid("projectId must be a valid UUID"),
});

/**
 * Validation for queue ID route parameters.
 */
export const queueIdSchema = z.object({
  id: z
    .string()
    .uuid("Queue id must be a valid UUID"),
});