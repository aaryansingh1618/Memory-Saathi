import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { AppError } from "../utils/errors.js";
import { getEnv } from "../config/env.js";

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const env = getEnv();

  // Log error
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}`, {
    error: err.message,
    stack: err.stack,
  });

  // Zod validation errors
  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    const message = firstIssue?.message && firstIssue.message !== "Required" 
      ? firstIssue.message 
      : `Validation failed: ${firstIssue?.path?.join(".") ?? "input"} is required`;
    res.status(400).json({
      success: false,
      error: message,
      details: err.flatten().fieldErrors,
    });
    return;
  }

  // Prisma errors
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const prismaErr = err;
    if (prismaErr.code === "P2002") {
      res.status(409).json({
        success: false,
        error: "A record with this value already exists",
        field: prismaErr.meta?.target,
      });
      return;
    }
    if (prismaErr.code === "P2025") {
      res.status(404).json({
        success: false,
        error: "Record not found",
      });
      return;
    }
  }

  // AppError (operational errors)
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  // Unexpected errors
  if (env.NODE_ENV === "production") {
    res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  } else {
    res.status(500).json({
      success: false,
      error: err.message,
      stack: err.stack,
    });
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    error: `Route ${req.method} ${req.path} not found`,
  });
}
