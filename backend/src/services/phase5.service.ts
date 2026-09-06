import prisma from "../config/prisma.js";
import { AppError } from "../utils/errors.js";

export async function startSession(patientId: string, input: { activityId: string; difficulty: "GENTLE" | "GUIDED" | "FOCUSED"; language?: string; metadata?: object | null }) {
  await activity(input.activityId);
  return prisma.session.create({ data: { patientId, activityId: input.activityId, difficulty: input.difficulty, language: input.language ?? "EN", metadata: input.metadata ?? undefined } });
}
export async function sessions(patientId: string) { return prisma.session.findMany({ where: { patientId }, include: { activity: { select: { id: true, key: true, name: true, cognitiveDomain: true } } }, orderBy: { startedAt: "desc" } }); }
async function session(patientId: string, id: string) { const item = await prisma.session.findFirst({ where: { id, patientId }, include: { activity: true, responses: true } }); if (!item) throw AppError.notFound("Session not found"); return item; }
export async function getSession(patientId: string, id: string) { return session(patientId, id); }
export async function submitResponse(patientId: string, sessionId: string, input: { questionId: string; userAnswer: string; responseTimeMs?: number; hintsUsed?: number }) {
  const current = await session(patientId, sessionId); if (current.status !== "IN_PROGRESS") throw AppError.conflict("Session is not in progress");
  const question = await prisma.activityQuestion.findFirst({ where: { id: input.questionId, activityId: current.activityId } }); if (!question) throw AppError.notFound("Activity question not found");
  return prisma.sessionResponse.create({ data: { sessionId, questionId: input.questionId, userAnswer: input.userAnswer, isCorrect: input.userAnswer.trim().toLowerCase() === question.correctAnswer.trim().toLowerCase(), responseTimeMs: input.responseTimeMs, hintsUsed: input.hintsUsed ?? 0 } });
}
export async function finishSession(patientId: string, id: string, status: "COMPLETED" | "ABANDONED") {
  const current = await session(patientId, id); if (current.status !== "IN_PROGRESS") throw AppError.conflict("Session is no longer in progress");
  if (status === "ABANDONED") return prisma.session.update({ where: { id }, data: { status, completedAt: new Date() } });
  const total = current.responses.length; const correct = current.responses.filter((response) => response.isCorrect).length; const score = total ? Math.round((correct / total) * 100) : 0;
  return prisma.$transaction(async (tx) => {
    const updated = await tx.session.update({ where: { id }, data: { status, score, completedAt: new Date() } });
    await tx.performanceRecord.create({ data: { patientId, sessionId: id, cognitiveDomain: current.activity.cognitiveDomain, score, source: "session", metadata: { observedTaskPerformance: true, responseCount: total, correctResponses: correct, difficulty: current.difficulty } } });
    return updated;
  });
}
export async function performance(patientId: string) { return prisma.performanceRecord.findMany({ where: { patientId }, orderBy: { recordedAt: "desc" } }); }
export async function createReport(patientId: string, generatedBy: string) {
  const [records, profile] = await Promise.all([
    prisma.performanceRecord.findMany({ where: { patientId } }),
    prisma.patientProfile.findUnique({ where: { userId: patientId }, select: { clinicalStage: true } }),
  ]);
  const average = records.length ? records.reduce((sum, item) => sum + item.score, 0) / records.length : null;
  return prisma.report.create({
    data: {
      patientId,
      generatedBy,
      type: "observed_task_performance_summary",
      content: {
        clinicianProvidedBaseline: {
          label: "Clinician-provided clinical stage/baseline",
          clinicalStage: profile?.clinicalStage ?? null,
          note: "This value is set exclusively by a clinician and is never inferred or modified by application performance data.",
        },
        observedTaskPerformance: {
          label: "Observed application task performance",
          recordCount: records.length,
          averageScore: average,
        },
        disclaimer: "This report summarises observed application task performance only. It is not a diagnosis, clinical assessment, treatment recommendation, or claim of dementia improvement.",
      },
    },
  });
}
export async function reports(patientId: string) { return prisma.report.findMany({ where: { patientId }, orderBy: { createdAt: "desc" } }); }
export async function createRoutine(patientId: string, createdById: string, input: { title: string; description?: string | null; timeOfDay: string; recurrence?: "DAILY" | "WEEKLY" | "MONTHLY" | "ONCE"; recurrenceDays?: number[] | null; isActive?: boolean }) { const { recurrenceDays, ...fields } = input; return prisma.routine.create({ data: { ...fields, patientId, createdById, timeOfDay: new Date(input.timeOfDay), ...(recurrenceDays ? { recurrenceDays } : {}) } }); }
export async function routines(patientId: string) { return prisma.routine.findMany({ where: { patientId }, include: { reminders: true }, orderBy: { timeOfDay: "asc" } }); }
async function routine(patientId: string, id: string) { const item = await prisma.routine.findFirst({ where: { id, patientId } }); if (!item) throw AppError.notFound("Routine not found"); return item; }
export async function updateRoutine(patientId: string, id: string, input: { timeOfDay?: string; [key: string]: unknown }) { await routine(patientId, id); const { timeOfDay, ...rest } = input; return prisma.routine.update({ where: { id }, data: { ...rest, ...(timeOfDay ? { timeOfDay: new Date(timeOfDay) } : {}) } as never }); }
export async function deactivateRoutine(patientId: string, id: string) { return updateRoutine(patientId, id, { isActive: false }); }
export async function completeRoutine(patientId: string, routineId: string) { await routine(patientId, routineId); return prisma.routineCompletion.create({ data: { patientId, routineId } }); }
export async function createReminder(patientId: string, routineId: string, input: { title: string; message?: string | null; remindAt: string; recurrence?: "DAILY" | "WEEKLY" | "MONTHLY" | "ONCE"; recurrenceDays?: number[] | null; isActive?: boolean; isVoiceEnabled?: boolean }) { await routine(patientId, routineId); const { recurrenceDays, ...fields } = input; return prisma.reminder.create({ data: { ...fields, routineId, remindAt: new Date(input.remindAt), ...(recurrenceDays ? { recurrenceDays } : {}) } }); }
export async function reminders(patientId: string, routineId: string) { await routine(patientId, routineId); return prisma.reminder.findMany({ where: { routineId }, orderBy: { remindAt: "asc" } }); }
async function reminder(patientId: string, routineId: string, id: string) { await routine(patientId, routineId); const item = await prisma.reminder.findFirst({ where: { id, routineId } }); if (!item) throw AppError.notFound("Reminder not found"); return item; }
export async function updateReminder(patientId: string, routineId: string, id: string, input: { remindAt?: string; [key: string]: unknown }) { await reminder(patientId, routineId, id); const { remindAt, ...rest } = input; return prisma.reminder.update({ where: { id }, data: { ...rest, ...(remindAt ? { remindAt: new Date(remindAt) } : {}) } as never }); }
export async function deactivateReminder(patientId: string, routineId: string, id: string) { return updateReminder(patientId, routineId, id, { isActive: false }); }
async function activity(id: string) { const item = await prisma.activity.findUnique({ where: { id } }); if (!item || !item.isActive) throw AppError.notFound("Activity not found"); return item; }
