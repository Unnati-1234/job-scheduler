import {
  Request,
  Response,
  NextFunction,
} from "express";

import { ZodSchema } from "zod";

type ValidationSource = "body" | "query";

export function validate(
  schema: ZodSchema,
  source: ValidationSource = "body"
) {
  return (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const input =
      source === "query"
        ? req.query
        : req.body;

    const result = schema.safeParse(input);

    if (!result.success) {
      return res.status(400).json({
        error: "Validation failed",
        details: result.error.issues.map(
          (issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })
        ),
      });
    }

    if (source === "body") {
      req.body = result.data;
    } else {
      Object.assign(req.query, result.data);
    }

    next();
  };
}