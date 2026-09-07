import { z } from "zod";

export const createScheduledJobSchema = z.object({
  queueId: z
    .string()
    .uuid("queueId must be a valid UUID"),

  name: z
    .string()
    .trim()
    .min(1, "Scheduled job name is required")
    .max(100, "Scheduled job name must be at most 100 characters"),

  cronExpression: z
    .string()
    .trim()
    .min(1, "cronExpression is required")
    .max(100, "cronExpression must be at most 100 characters"),

  payloadTemplate: z
    .unknown()
    .refine(
      (value) => value !== null,
      "payloadTemplate cannot be null"
    ),
});

export const listScheduledJobsSchema = z.object({
  queueId: z
    .string()
    .uuid("queueId must be a valid UUID"),
});

export const scheduledJobIdSchema = z.object({
  id: z
    .string()
    .uuid("Scheduled job id must be a valid UUID"),
});