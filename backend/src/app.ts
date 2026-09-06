import cors from "cors";
import express from "express";
import helmet from "helmet";
import { getEnv } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { authRouter } from "./routes/auth.routes.js";
import { activityRouter } from "./routes/activity.routes.js";
import { memoryRouter } from "./routes/memory.routes.js";
import { phase5Router } from "./routes/phase5.routes.js";

export function createApp(): express.Express {
  const env = getEnv();
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN }));
  app.use(express.json({ limit: "1mb" }));
  app.get("/health", (_req, res) => res.status(200).json({ success: true, data: { status: "ok" } }));
  app.use("/auth", authRouter);
  app.use("/patients/:patientId/memories", memoryRouter);
  app.use("/patients/:patientId", phase5Router);
  app.use("/activities", activityRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
