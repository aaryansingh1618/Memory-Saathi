import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as activities from "../services/activity.service.js";

export const createActivity = asyncHandler(async (req: Request, res: Response) => { const activity = await activities.createActivity(req.body); res.status(201).json({ success: true, data: { activity } }); });
export const listActivities = asyncHandler(async (_req: Request, res: Response) => { res.json({ success: true, data: { activities: await activities.listActivities() } }); });
export const getActivity = asyncHandler(async (req: Request, res: Response) => { res.json({ success: true, data: { activity: await activities.getActivity(req.params.activityId) } }); });
export const updateActivity = asyncHandler(async (req: Request, res: Response) => { res.json({ success: true, data: { activity: await activities.updateActivity(req.params.activityId, req.body) } }); });
export const deleteActivity = asyncHandler(async (req: Request, res: Response) => { res.json({ success: true, data: { activity: await activities.deactivateActivity(req.params.activityId) } }); });
export const createQuestion = asyncHandler(async (req: Request, res: Response) => { const question = await activities.createQuestion(req.params.activityId, req.body); res.status(201).json({ success: true, data: { question } }); });
export const listQuestions = asyncHandler(async (req: Request, res: Response) => { res.json({ success: true, data: { questions: await activities.listQuestions(req.params.activityId) } }); });
export const updateQuestion = asyncHandler(async (req: Request, res: Response) => { res.json({ success: true, data: { question: await activities.updateQuestion(req.params.activityId, req.params.questionId, req.body) } }); });
export const deleteQuestion = asyncHandler(async (req: Request, res: Response) => { await activities.deleteQuestion(req.params.activityId, req.params.questionId); res.status(204).send(); });
