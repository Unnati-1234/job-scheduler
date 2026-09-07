import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import prisma from "../db/prisma";
import {
  requireAuth,
  AuthRequest,
} from "../middleware/auth.middleware";

import { env } from "../config/env";
import { validate } from "../middleware/validate.middleware";

import {
  registerSchema,
  loginSchema,
} from "../validators/auth.validator";

const router = Router();

/*
 * ============================================================
 * REGISTER
 * ============================================================
 *
 * POST /auth/register
 *
 * Request:
 * {
 *   name: string,
 *   email: string,
 *   password: string
 * }
 *
 * Flow:
 *
 * Request
 *   ↓
 * Zod validation
 *   ↓
 * Check existing user
 *   ↓
 * Hash password
 *   ↓
 * Create user
 *   ↓
 * Response
 */

router.post(
  "/register",
  validate(registerSchema),
  async (req, res) => {
    try {
      const {
        email,
        password,
        name,
      } = req.body;

      /*
       * Check whether a user with this email already exists.
       */
      const existingUser = await prisma.user.findUnique({
        where: { email },
      });

      if (existingUser) {
        return res.status(409).json({
          error: "A user with this email already exists",
        });
      }

      /*
       * Never store plain-text passwords.
       *
       * bcrypt hashes the password using a salt.
       */
      const passwordHash = await bcrypt.hash(
        password,
        10
      );

      /*
       * Create the user in PostgreSQL.
       */
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash,
          name,
        },
      });

      return res.status(201).json({
        id: user.id,
        email: user.email,
        name: user.name,
      });
    } catch (err) {
      console.error(
        "Registration error:",
        err
      );

      return res.status(500).json({
        error:
          "Something went wrong during registration",
      });
    }
  }
);

/*
 * ============================================================
 * LOGIN
 * ============================================================
 *
 * POST /auth/login
 *
 * Request:
 * {
 *   email: string,
 *   password: string
 * }
 */

router.post(
  "/login",
  validate(loginSchema),
  async (req, res) => {
    try {
      const {
        email,
        password,
      } = req.body;

      /*
       * Find the user.
       */
      const user = await prisma.user.findUnique({
        where: { email },
      });

      /*
       * Use the same error message whether the email
       * doesn't exist or the password is incorrect.
       *
       * This avoids revealing which emails are registered.
       */
      if (!user) {
        return res.status(401).json({
          error: "Invalid email or password",
        });
      }

      /*
       * Compare the supplied password against
       * the stored bcrypt hash.
       */
      const isValid = await bcrypt.compare(
        password,
        user.passwordHash
      );

      if (!isValid) {
        return res.status(401).json({
          error: "Invalid email or password",
        });
      }

      /*
       * Authentication succeeded.
       *
       * Create a signed JWT containing the user's identity.
       */
      const token = jwt.sign(
        {
          userId: user.id,
          email: user.email,
        },
        env.jwtSecret,
        {
          expiresIn: "7d",
        }
      );

      return res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
        },
      });
    } catch (err) {
      console.error(
        "Login error:",
        err
      );

      return res.status(500).json({
        error:
          "Something went wrong during login",
      });
    }
  }
);

/*
 * ============================================================
 * CURRENT USER
 * ============================================================
 *
 * GET /auth/me
 *
 * Requires:
 *
 * Authorization: Bearer <JWT>
 */

router.get(
  "/me",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const user =
        await prisma.user.findUnique({
          where: {
            id: req.userId as string,
          },

          select: {
            id: true,
            email: true,
            name: true,
            createdAt: true,
          },
        });

      if (!user) {
        return res.status(404).json({
          error: "User not found",
        });
      }

      return res.json(user);
    } catch (err) {
      console.error(
        "Get current user error:",
        err
      );

      return res.status(500).json({
        error:
          "Something went wrong while fetching user",
      });
    }
  }
);

export default router;