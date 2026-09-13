import cors from "cors";
import express from "express";
import helmet from "helmet";
import { getEnv } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { apiRateLimit, authRateLimit, aiRateLimit } from "./middleware/rateLimit.js";
import { sanitizeInput } from "./middleware/sanitize.js";
import { authRouter } from "./routes/auth.routes.js";
import { activityRouter } from "./routes/activity.routes.js";
import { memoryRouter } from "./routes/memory.routes.js";
import { phase5Router } from "./routes/phase5.routes.js";
import { aiRouter } from "./routes/ai.routes.js";
import { eventsRouter } from "./controllers/events.controller.js";
import { chat as aiChatHandler } from "./controllers/ai.controller.js";
import { chatSchema } from "./validation/ai.js";
import { authenticate, requireRoles } from "./middleware/auth.js";
import { validate } from "./middleware/validate.js";

export function createApp(): express.Express {
  const env = getEnv();
  const app = express();
  app.disable("x-powered-by");

  // ── Security Hardening ──────────────────────────────────────────────────
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'", env.CORS_ORIGIN || "http://localhost:5173"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(cors({ origin: env.CORS_ORIGIN }));
  app.use(express.json({ limit: "1mb" }));
  app.use(sanitizeInput);

  // ── Health & Landing Check ─────────────────────────────────────────────
  app.get("/", (_req, res) => res.status(200).json({
    success: true,
    name: "MemorySaathi API Server",
    status: "online",
    frontendUrl: env.CORS_ORIGIN || "http://localhost:5173",
    message: "MemorySaathi Backend is running! For the interactive UI, visit http://localhost:5173",
  }));
  app.get("/health", (_req, res) => res.status(200).json({ success: true, data: { status: "ok" } }));

  // ── Real-time Events (SSE) ──────────────────────────────────────────────
  app.use("/events", eventsRouter);

  // ── Auth Routes (strict rate limit) ─────────────────────────────────────
  app.use("/auth", authRateLimit, authRouter);

  // ── API Routes (general rate limit) ─────────────────────────────────────
  app.use("/patients/:patientId/memories", apiRateLimit, memoryRouter);
  app.use("/patients/:patientId/ai", aiRateLimit, aiRouter);
  app.use("/patients/:patientId", apiRateLimit, phase5Router);
  app.use("/activities", apiRateLimit, activityRouter);
  app.post("/ai/chat", aiRateLimit, authenticate, requireRoles("PATIENT", "CAREGIVER", "DOCTOR"), validate(chatSchema), aiChatHandler);

  // ── Error Handling ──────────────────────────────────────────────────────
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
