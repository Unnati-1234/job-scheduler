import {
  Request,
  Response,
  NextFunction,
} from "express";

import jwt from "jsonwebtoken";

import { env } from "../config/env";

/*
 * ============================================================
 * AUTHENTICATED REQUEST
 * ============================================================
 *
 * We extend Express Request so protected routes can access:
 *
 * req.userId
 * req.userEmail
 */

export interface AuthRequest extends Request {
  userId?: string;
  userEmail?: string;
}

/*
 * ============================================================
 * REQUIRE AUTHENTICATION
 * ============================================================
 *
 * Expected request header:
 *
 * Authorization: Bearer <JWT>
 *
 * Flow:
 *
 * Request
 *   ↓
 * Check Authorization header
 *   ↓
 * Extract token
 *   ↓
 * Verify JWT
 *   ↓
 * Store user information
 *   ↓
 * next()
 */

export function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader =
    req.headers.authorization;

  /*
   * Authorization header missing or malformed.
   */
  if (
    !authHeader ||
    !authHeader.startsWith("Bearer ")
  ) {
    return res.status(401).json({
      error: "No token provided",
    });
  }

  /*
   * Extract the token.
   *
   * "Bearer abc123"
   *
   * becomes:
   *
   * "abc123"
   */
  const token = authHeader
    .substring(7)
    .trim();

  if (!token) {
    return res.status(401).json({
      error: "No token provided",
    });
  }

  try {
    /*
     * Verify the JWT signature and expiration.
     *
     * The secret is obtained from our centralized
     * environment configuration.
     */
    const decoded = jwt.verify(
      token,
      env.jwtSecret
    ) as {
      userId: string;
      email: string;
    };

    /*
     * Store authenticated user information
     * on the request.
     */
    req.userId = decoded.userId;
    req.userEmail = decoded.email;

    /*
     * Authentication succeeded.
     */
    next();
  } catch (err) {
    /*
     * jwt.verify() throws if:
     *
     * - token is invalid
     * - token has expired
     * - token was modified
     * - signature doesn't match
     */
    return res.status(401).json({
      error: "Invalid or expired token",
    });
  }
}