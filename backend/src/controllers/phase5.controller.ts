import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as service from "../services/phase5.service.js";

export const start = asyncHandler(async (req: AuthRequest, res: Response) => res.status(201).json({ success: true, data: { session: await service.startSession(req.params.patientId, req.body) } }));
export const sessionList = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { sessions: await service.sessions(req.params.patientId) } }));
export const sessionGet = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { session: await service.getSession(req.params.patientId, req.params.sessionId) } }));
export const response = asyncHandler(async (req: AuthRequest, res: Response) => res.status(201).json({ success: true, data: { response: await service.submitResponse(req.params.patientId, req.params.sessionId, req.body) } }));
export const complete = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { session: await service.finishSession(req.params.patientId, req.params.sessionId, "COMPLETED") } }));
export const abandon = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { session: await service.finishSession(req.params.patientId, req.params.sessionId, "ABANDONED") } }));
export const performance = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { performance: await service.performance(req.params.patientId) } }));
export const generateReport = asyncHandler(async (req: AuthRequest, res: Response) => res.status(201).json({ success: true, data: { report: await service.createReport(req.params.patientId, req.user!.id) } }));
export const reportList = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { reports: await service.reports(req.params.patientId) } }));
export const routineCreate = asyncHandler(async (req: AuthRequest, res: Response) => res.status(201).json({ success: true, data: { routine: await service.createRoutine(req.params.patientId, req.user!.id, req.body) } }));
export const routineList = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { routines: await service.routines(req.params.patientId) } }));
export const routineUpdate = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { routine: await service.updateRoutine(req.params.patientId, req.params.routineId, req.body) } }));
export const routineDelete = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { routine: await service.deactivateRoutine(req.params.patientId, req.params.routineId) } }));
export const routineComplete = asyncHandler(async (req: AuthRequest, res: Response) => res.status(201).json({ success: true, data: { completion: await service.completeRoutine(req.params.patientId, req.params.routineId) } }));
export const reminderCreate = asyncHandler(async (req: AuthRequest, res: Response) => res.status(201).json({ success: true, data: { reminder: await service.createReminder(req.params.patientId, req.params.routineId, req.body) } }));
export const reminderList = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { reminders: await service.reminders(req.params.patientId, req.params.routineId) } }));
export const reminderUpdate = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { reminder: await service.updateReminder(req.params.patientId, req.params.routineId, req.params.reminderId, req.body) } }));
export const reminderDelete = asyncHandler(async (req: AuthRequest, res: Response) => res.json({ success: true, data: { reminder: await service.deactivateReminder(req.params.patientId, req.params.routineId, req.params.reminderId) } }));
export const alertList = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { getActiveAlerts } = await import("../services/cognitive-analysis.service.js");
  res.json({ success: true, data: { alerts: await getActiveAlerts(req.params.patientId) } });
});
export const alertAck = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { acknowledgeAlert } = await import("../services/cognitive-analysis.service.js");
  res.json({ success: true, data: { alert: await acknowledgeAlert(req.params.alertId, req.user!.email || req.user!.id) } });
});
export const reviewDue = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { getDueCards } = await import("../services/spaced-repetition.service.js");
  res.json({ success: true, data: await getDueCards(req.params.patientId) });
});
