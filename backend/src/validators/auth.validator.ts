import { z } from "zod";

/*
 * ============================================================
 * REGISTER VALIDATION
 * ============================================================
 *
 * Defines exactly what data is accepted when creating
 * a new user account.
 */

export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must contain at least 2 characters")
    .max(100, "Name cannot exceed 100 characters"),

  email: z
    .string()
    .trim()
    .email("Please provide a valid email address")
    .transform((value) => value.toLowerCase()),

  password: z
    .string()
    .min(8, "Password must contain at least 8 characters")
    .max(100, "Password cannot exceed 100 characters"),
});

/*
 * ============================================================
 * LOGIN VALIDATION
 * ============================================================
 */

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Please provide a valid email address")
    .transform((value) => value.toLowerCase()),

  password: z
    .string()
    .min(1, "Password is required")
    .max(100, "Password cannot exceed 100 characters"),
});

/*
 * ============================================================
 * TYPES
 * ============================================================
 *
 * These TypeScript types are automatically generated from
 * the Zod schemas.
 */

export type RegisterInput = z.infer<typeof registerSchema>;

export type LoginInput = z.infer<typeof loginSchema>;