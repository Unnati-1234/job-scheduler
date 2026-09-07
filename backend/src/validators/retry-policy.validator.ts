import { z } from "zod";

export const retryStrategySchema = z.enum(
  ["FIXED", "LINEAR", "EXPONENTIAL"],
  {
    message: "strategy must be FIXED, LINEAR, or EXPONENTIAL",
  }
);

export const createRetryPolicySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Retry policy name is required")
      .max(100, "Retry policy name must be at most 100 characters"),

    strategy: retryStrategySchema.default("EXPONENTIAL"),

    maxRetries: z
      .number()
      .int("maxRetries must be an integer")
      .min(0, "maxRetries cannot be negative")
      .max(100, "maxRetries cannot exceed 100")
      .default(5),

    baseDelayMs: z
      .number()
      .int("baseDelayMs must be an integer")
      .min(0, "baseDelayMs cannot be negative")
      .max(86_400_000, "baseDelayMs cannot exceed 24 hours")
      .default(1000),

    maxDelayMs: z
      .number()
      .int("maxDelayMs must be an integer")
      .min(0, "maxDelayMs cannot be negative")
      .max(86_400_000, "maxDelayMs cannot exceed 24 hours")
      .nullable()
      .optional(),
  })
  .refine(
    (data) =>
      data.maxDelayMs === undefined ||
      data.maxDelayMs === null ||
      data.maxDelayMs >= data.baseDelayMs,
    {
      message: "maxDelayMs must be greater than or equal to baseDelayMs",
      path: ["maxDelayMs"],
    }
  );

export const updateRetryPolicySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Retry policy name cannot be empty")
      .max(100, "Retry policy name must be at most 100 characters")
      .optional(),

    strategy: retryStrategySchema.optional(),

    maxRetries: z
      .number()
      .int("maxRetries must be an integer")
      .min(0, "maxRetries cannot be negative")
      .max(100, "maxRetries cannot exceed 100")
      .optional(),

    baseDelayMs: z
      .number()
      .int("baseDelayMs must be an integer")
      .min(0, "baseDelayMs cannot be negative")
      .max(86_400_000, "baseDelayMs cannot exceed 24 hours")
      .optional(),

    maxDelayMs: z
      .number()
      .int("maxDelayMs must be an integer")
      .min(0, "maxDelayMs cannot be negative")
      .max(86_400_000, "maxDelayMs cannot exceed 24 hours")
      .nullable()
      .optional(),
  })
  .refine(
    (data) =>
      data.maxDelayMs === undefined ||
      data.maxDelayMs === null ||
      data.baseDelayMs === undefined ||
      data.maxDelayMs >= data.baseDelayMs,
    {
      message: "maxDelayMs must be greater than or equal to baseDelayMs",
      path: ["maxDelayMs"],
    }
  );

export const retryPolicyIdSchema = z.object({
  id: z.string().uuid("Retry policy id must be a valid UUID"),
});