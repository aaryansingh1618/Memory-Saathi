import { Router } from "express";
import * as controller from "../controllers/activity.controller.js";
import { authenticate, requireRoles } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { activityIdSchema, createActivitySchema, createQuestionSchema, questionIdSchema, updateActivitySchema, updateQuestionSchema } from "../validation/activity.js";

export const activityRouter = Router();
activityRouter.use(authenticate);
activityRouter.get("/", controller.listActivities);
activityRouter.get("/:activityId", validate(activityIdSchema), controller.getActivity);
activityRouter.post("/", requireRoles("ADMIN"), validate(createActivitySchema), controller.createActivity);
activityRouter.patch("/:activityId", requireRoles("ADMIN"), validate(updateActivitySchema), controller.updateActivity);
activityRouter.delete("/:activityId", requireRoles("ADMIN"), validate(activityIdSchema), controller.deleteActivity);
activityRouter.get("/:activityId/questions", requireRoles("ADMIN"), validate(activityIdSchema), controller.listQuestions);
activityRouter.post("/:activityId/questions", requireRoles("ADMIN"), validate(createQuestionSchema), controller.createQuestion);
activityRouter.patch("/:activityId/questions/:questionId", requireRoles("ADMIN"), validate(updateQuestionSchema), controller.updateQuestion);
activityRouter.delete("/:activityId/questions/:questionId", requireRoles("ADMIN"), validate(questionIdSchema), controller.deleteQuestion);
