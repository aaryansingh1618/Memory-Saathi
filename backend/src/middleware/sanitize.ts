/**
 * Input Sanitization Middleware
 * 
 * Strips potential XSS vectors from request body, query, and params.
 * Lightweight server-side defence layer — does not replace frontend validation.
 */

import type { NextFunction, Request, Response } from "express";

/**
 * Recursively sanitize strings in an object by removing HTML tags and common XSS patterns.
 */
function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")  // Remove <script> blocks
      .replace(/<[^>]*>/g, "")                                              // Remove HTML tags
      .replace(/javascript:/gi, "")                                         // Remove javascript: protocol
      .replace(/on\w+\s*=\s*["'][^"']*["']/gi, "")                         // Remove event handlers
      .replace(/data:\s*text\/html/gi, "")                                  // Remove data:text/html
      .trim();
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value !== null && typeof value === "object") {
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      sanitized[k] = sanitizeValue(v);
    }
    return sanitized;
  }
  return value;
}

/**
 * Express middleware that sanitizes req.body, req.query, and req.params.
 */
export function sanitizeInput(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeValue(req.body) as typeof req.body;
  }
  if (req.query && typeof req.query === "object") {
    req.query = sanitizeValue(req.query) as typeof req.query;
  }
  if (req.params && typeof req.params === "object") {
    req.params = sanitizeValue(req.params) as typeof req.params;
  }
  next();
}
