import { z } from "zod";

/**
 * Validate creation of a job dependency.
 *
 * Example:
 *
 * jobId = B
 * dependsOnJobId = A
 *
 * Means:
 * B depends on A.
 */
export const createJobDependencySchema = z
  .object({
    jobId: z.string().uuid("jobId must be a valid UUID"),

    dependsOnJobId: z
      .string()
      .uuid("dependsOnJobId must be a valid UUID"),
  })
  .refine(
    (data) => data.jobId !== data.dependsOnJobId,
    {
      message: "A job cannot depend on itself",
      path: ["dependsOnJobId"],
    }
  );

/**
 * Validate job ID route parameter.
 */
export const jobDependencyJobIdSchema = z.object({
  jobId: z.string().uuid("jobId must be a valid UUID"),
});

/**
 * Validate dependency ID route parameter.
 */
export const jobDependencyIdSchema = z.object({
  id: z.string().uuid("Dependency id must be a valid UUID"),
});