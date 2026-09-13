/**
 * Rate Limiting Middleware
 * 
 * Protects the API against brute force attacks, DDoS, and abuse.
 * Uses in-memory sliding window counters (no Redis dependency for simplicity).
 */

import type { NextFunction, Request, Response } from "express";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const store = new Map<string, RateLimitEntry>();

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (now > entry.resetAt) store.delete(key);
  }
}, 5 * 60 * 1000);

function getClientKey(req: Request, prefix: string): string {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  return `${prefix}:${ip}`;
}

const isDev = process.env.NODE_ENV !== "production";

export function resetRateLimits() {
  store.clear();
}

// Reset store immediately
store.clear();

interface RateLimitOptions {
  windowMs: number;   // time window in milliseconds
  maxRequests: number; // max requests per window
  prefix: string;      // key prefix to namespace different limiters
  message?: string;
}

export function rateLimit(options: RateLimitOptions) {
  const { windowMs, maxRequests, prefix, message } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    // In local development / testing, bypass or use very high limit to prevent dev lockout
    const isLocalhost = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
    if (isDev && isLocalhost) {
      next();
      return;
    }

    const effectiveMax = isDev ? Math.max(maxRequests * 20, 100) : maxRequests;
    const key = getClientKey(req, prefix);
    const now = Date.now();

    let entry = store.get(key);

    if (!entry || now > entry.resetAt) {
      entry = { count: 1, resetAt: now + windowMs };
      store.set(key, entry);
    } else {
      entry.count++;
    }

    // Set standard rate limit headers
    const remaining = Math.max(0, effectiveMax - entry.count);
    res.setHeader("X-RateLimit-Limit", effectiveMax.toString());
    res.setHeader("X-RateLimit-Remaining", remaining.toString());
    res.setHeader("X-RateLimit-Reset", Math.ceil(entry.resetAt / 1000).toString());

    if (entry.count > effectiveMax) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", retryAfter.toString());
      res.status(429).json({
        success: false,
        error: message || "Too many requests. Please try again later.",
        retryAfterSeconds: retryAfter,
      });
      return;
    }

    next();
  };
}

// ── Pre-configured rate limiters ────────────────────────────────────────────

/** Strict rate limit for login/register: 5 attempts per 15 min per IP in prod */
export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  prefix: "auth",
  message: "Too many login attempts. Please wait 15 minutes before trying again.",
});

/** Moderate rate limit for general API: 100 req/min per IP */
export const apiRateLimit = rateLimit({
  windowMs: 60 * 1000,
  maxRequests: 100,
  prefix: "api",
});

/** Tight rate limit for AI generation: 10 req/min per IP */
export const aiRateLimit = rateLimit({
  windowMs: 60 * 1000,
  maxRequests: 10,
  prefix: "ai",
  message: "AI generation rate limit exceeded. Please wait before generating more questions.",
});
