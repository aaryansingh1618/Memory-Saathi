import { z } from "zod";

const uuid = z.string().uuid();
const params = (shape: Record<string, z.ZodTypeAny>) => z.object({ params: z.object(shape) });
export const patientSchema = params({ patientId: uuid });
export const sessionSchema = params({ patientId: uuid, sessionId: uuid });
export const routineSchema = params({ patientId: uuid, routineId: uuid });
export const reminderSchema = params({ patientId: uuid, routineId: uuid, reminderId: uuid });
export const alertSchema = params({ patientId: uuid, alertId: uuid });
const difficulty = z.enum(["GENTLE", "GUIDED", "FOCUSED"]);
const recurrence = z.enum(["DAILY", "WEEKLY", "MONTHLY", "ONCE"]);
export const startSessionSchema = z.object({ params: z.object({ patientId: uuid }), body: z.object({ activityId: uuid, difficulty, language: z.string().min(2).max(10).optional(), metadata: z.record(z.unknown()).optional().nullable() }) });
export const responseSchema = z.object({ params: z.object({ patientId: uuid, sessionId: uuid }), body: z.object({ questionId: uuid, userAnswer: z.string().trim().min(1).max(2000), responseTimeMs: z.number().int().nonnegative().optional(), hintsUsed: z.number().int().nonnegative().optional() }) });
const routineFields = z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(2000).optional().nullable(), timeOfDay: z.string().datetime(), recurrence: recurrence.optional(), recurrenceDays: z.array(z.number().int().min(1).max(7)).max(7).optional().nullable(), isActive: z.boolean().optional() });
export const createRoutineSchema = z.object({ params: z.object({ patientId: uuid }), body: routineFields });
export const updateRoutineSchema = z.object({ params: z.object({ patientId: uuid, routineId: uuid }), body: routineFields.partial() });
const reminderFields = z.object({ title: z.string().trim().min(1).max(200), message: z.string().trim().max(2000).optional().nullable(), remindAt: z.string().datetime(), recurrence: recurrence.optional(), recurrenceDays: z.array(z.number().int().min(1).max(7)).max(7).optional().nullable(), isActive: z.boolean().optional(), isVoiceEnabled: z.boolean().optional() });
export const createReminderSchema = z.object({ params: z.object({ patientId: uuid, routineId: uuid }), body: reminderFields });
export const updateReminderSchema = z.object({ params: z.object({ patientId: uuid, routineId: uuid, reminderId: uuid }), body: reminderFields.partial() });
