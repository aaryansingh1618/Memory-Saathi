import { Router } from "express";
import * as controller from "../controllers/ai.controller.js";
import { authenticate, authorizePatientAccess, requireRoles } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { generateQuestionsSchema, chatSchema } from "../validation/ai.js";

export const aiRouter = Router({ mergeParams: true });

aiRouter.use(authenticate, authorizePatientAccess());

aiRouter.post(
  "/generate-questions",
  requireRoles("PATIENT", "CAREGIVER", "DOCTOR", "ADMIN"),
  validate(generateQuestionsSchema),
  controller.generateQuestions
);

aiRouter.post(
  "/chat",
  requireRoles("PATIENT", "CAREGIVER", "DOCTOR"),
  validate(chatSchema),
  controller.chat
);
