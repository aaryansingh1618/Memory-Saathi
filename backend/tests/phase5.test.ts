import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  session: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  sessionResponse: { create: vi.fn() },
  activityQuestion: { findFirst: vi.fn() },
  activity: { findUnique: vi.fn() },
  performanceRecord: { create: vi.fn(), findMany: vi.fn() },
  patientProfile: { findUnique: vi.fn() },
  report: { create: vi.fn(), findMany: vi.fn() },
  routine: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  routineCompletion: { create: vi.fn() },
  reminder: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn({
    session: { update: vi.fn().mockResolvedValue({ id: "session-1", status: "COMPLETED", score: 50 }) },
    performanceRecord: { create: vi.fn().mockResolvedValue({ id: "perf-1" }) },
  })),
}));
vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import * as service from "../src/services/phase5.service.js";
import { requireRoles } from "../src/middleware/auth.js";

describe("Phase 5 sessions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a session for a valid activity", async () => {
    prismaMock.activity.findUnique.mockResolvedValue({ id: "activity-1", isActive: true });
    prismaMock.session.create.mockResolvedValue({ id: "session-1", status: "IN_PROGRESS" });
    const result = await service.startSession("patient-1", { activityId: "activity-1", difficulty: "GENTLE" });
    expect(prismaMock.session.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ patientId: "patient-1", activityId: "activity-1", difficulty: "GENTLE" }),
    }));
    expect(result).toEqual({ id: "session-1", status: "IN_PROGRESS" });
  });

  it("rejects session creation for inactive activity", async () => {
    prismaMock.activity.findUnique.mockResolvedValue(null);
    await expect(service.startSession("patient-1", { activityId: "missing", difficulty: "GENTLE" })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("lists sessions for a patient", async () => {
    prismaMock.session.findMany.mockResolvedValue([{ id: "session-1" }]);
    const result = await service.sessions("patient-1");
    expect(prismaMock.session.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { patientId: "patient-1" } }));
    expect(result).toHaveLength(1);
  });

  it("retrieves a specific session belonging to the patient", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", patientId: "patient-1" });
    const result = await service.getSession("patient-1", "session-1");
    expect(prismaMock.session.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "session-1", patientId: "patient-1" } }));
    expect(result.id).toBe("session-1");
  });

  it("rejects retrieval of a session not belonging to the patient", async () => {
    prismaMock.session.findFirst.mockResolvedValue(null);
    await expect(service.getSession("patient-1", "session-other")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("Phase 5 session responses and scoring", () => {
  beforeEach(() => vi.clearAllMocks());

  it("submits a response and scores server-side", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "IN_PROGRESS", activityId: "activity-1", responses: [] });
    prismaMock.activityQuestion.findFirst.mockResolvedValue({ id: "q-1", activityId: "activity-1", correctAnswer: "Mother" });
    prismaMock.sessionResponse.create.mockResolvedValue({ id: "resp-1", isCorrect: true });
    const result = await service.submitResponse("patient-1", "session-1", { questionId: "q-1", userAnswer: "Mother" });
    expect(prismaMock.sessionResponse.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ isCorrect: true, userAnswer: "Mother" }),
    }));
    expect(result.isCorrect).toBe(true);
  });

  it("marks incorrect answer when answer does not match", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "IN_PROGRESS", activityId: "activity-1", responses: [] });
    prismaMock.activityQuestion.findFirst.mockResolvedValue({ id: "q-1", activityId: "activity-1", correctAnswer: "Mother" });
    prismaMock.sessionResponse.create.mockImplementation(({ data }: { data: { isCorrect: boolean } }) =>
      Promise.resolve({ id: "resp-1", ...data }),
    );
    const result = await service.submitResponse("patient-1", "session-1", { questionId: "q-1", userAnswer: "Father" });
    expect(result.isCorrect).toBe(false);
  });

  it("rejects responses for completed sessions", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "COMPLETED", activityId: "activity-1", responses: [] });
    await expect(service.submitResponse("patient-1", "session-1", { questionId: "q-1", userAnswer: "x" })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rejects responses for questions not in the session activity", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "IN_PROGRESS", activityId: "activity-1", responses: [] });
    prismaMock.activityQuestion.findFirst.mockResolvedValue(null);
    await expect(service.submitResponse("patient-1", "session-1", { questionId: "q-wrong", userAnswer: "x" })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("Phase 5 session completion and performance records", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a performance record on session completion", async () => {
    const responses = [{ isCorrect: true }, { isCorrect: false }];
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "IN_PROGRESS", activityId: "activity-1", activity: { cognitiveDomain: "RECALL" }, difficulty: "GENTLE", responses });
    const txSession = { update: vi.fn().mockResolvedValue({ id: "session-1", status: "COMPLETED", score: 50 }) };
    const txPerf = { create: vi.fn().mockResolvedValue({ id: "perf-1" }) };
    prismaMock.$transaction.mockImplementation((fn: (tx: { session: typeof txSession; performanceRecord: typeof txPerf }) => Promise<unknown>) =>
      fn({ session: txSession, performanceRecord: txPerf }),
    );
    await service.finishSession("patient-1", "session-1", "COMPLETED");
    expect(txPerf.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        patientId: "patient-1",
        cognitiveDomain: "RECALL",
        score: 50,
        source: "session",
        metadata: expect.objectContaining({ observedTaskPerformance: true }),
      }),
    }));
  });

  it("abandons a session without creating a performance record", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "IN_PROGRESS", activityId: "activity-1", responses: [] });
    prismaMock.session.update.mockResolvedValue({ id: "session-1", status: "ABANDONED" });
    const result = await service.finishSession("patient-1", "session-1", "ABANDONED");
    expect(result.status).toBe("ABANDONED");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("rejects completing an already completed session", async () => {
    prismaMock.session.findFirst.mockResolvedValue({ id: "session-1", status: "COMPLETED", responses: [] });
    await expect(service.finishSession("patient-1", "session-1", "COMPLETED")).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("Phase 5 performance history", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns performance records for a patient ordered by date", async () => {
    prismaMock.performanceRecord.findMany.mockResolvedValue([{ id: "p-1" }, { id: "p-2" }]);
    const result = await service.performance("patient-1");
    expect(prismaMock.performanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { patientId: "patient-1" }, orderBy: { recordedAt: "desc" } }));
    expect(result).toHaveLength(2);
  });
});

describe("Phase 5 reports with clinical stage distinction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("includes clinician-provided clinical stage in report", async () => {
    prismaMock.performanceRecord.findMany.mockResolvedValue([{ score: 80 }, { score: 60 }]);
    prismaMock.patientProfile.findUnique.mockResolvedValue({ clinicalStage: "Mild Cognitive Impairment" });
    const reportData = {
      id: "report-1",
      content: {
        clinicianProvidedBaseline: { label: "Clinician-provided clinical stage/baseline", clinicalStage: "Mild Cognitive Impairment", note: expect.any(String) },
        observedTaskPerformance: { label: "Observed application task performance", recordCount: 2, averageScore: 70 },
        disclaimer: expect.stringContaining("not a diagnosis"),
      },
    };
    prismaMock.report.create.mockResolvedValue(reportData);
    const result = await service.createReport("patient-1", "doctor-1");
    expect(prismaMock.patientProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "patient-1" } }));
    expect(prismaMock.report.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        content: expect.objectContaining({
          clinicianProvidedBaseline: expect.objectContaining({ clinicalStage: "Mild Cognitive Impairment" }),
          observedTaskPerformance: expect.objectContaining({ recordCount: 2, averageScore: 70 }),
        }),
      }),
    }));
  });

  it("handles missing patient profile gracefully", async () => {
    prismaMock.performanceRecord.findMany.mockResolvedValue([]);
    prismaMock.patientProfile.findUnique.mockResolvedValue(null);
    prismaMock.report.create.mockResolvedValue({ id: "report-1" });
    await service.createReport("patient-1", "doctor-1");
    expect(prismaMock.report.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        content: expect.objectContaining({
          clinicianProvidedBaseline: expect.objectContaining({ clinicalStage: null }),
        }),
      }),
    }));
  });

  it("lists reports for a patient", async () => {
    prismaMock.report.findMany.mockResolvedValue([{ id: "r-1" }]);
    const result = await service.reports("patient-1");
    expect(result).toHaveLength(1);
  });
});

describe("Phase 5 routines", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a routine with caregiver as creator", async () => {
    prismaMock.routine.create.mockResolvedValue({ id: "routine-1", patientId: "patient-1", createdById: "caregiver-1" });
    const result = await service.createRoutine("patient-1", "caregiver-1", { title: "Morning Walk", timeOfDay: "2024-01-01T08:00:00.000Z" });
    expect(prismaMock.routine.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ patientId: "patient-1", createdById: "caregiver-1", title: "Morning Walk" }),
    }));
    expect(result.id).toBe("routine-1");
  });

  it("lists routines for a patient including reminders", async () => {
    prismaMock.routine.findMany.mockResolvedValue([{ id: "routine-1", reminders: [] }]);
    const result = await service.routines("patient-1");
    expect(prismaMock.routine.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { patientId: "patient-1" }, include: { reminders: true } }));
    expect(result).toHaveLength(1);
  });

  it("soft-deletes a routine by deactivating it", async () => {
    prismaMock.routine.findFirst.mockResolvedValue({ id: "routine-1", patientId: "patient-1" });
    prismaMock.routine.update.mockResolvedValue({ id: "routine-1", isActive: false });
    const result = await service.deactivateRoutine("patient-1", "routine-1");
    expect(result.isActive).toBe(false);
  });

  it("records a routine completion", async () => {
    prismaMock.routine.findFirst.mockResolvedValue({ id: "routine-1", patientId: "patient-1" });
    prismaMock.routineCompletion.create.mockResolvedValue({ id: "comp-1", routineId: "routine-1" });
    const result = await service.completeRoutine("patient-1", "routine-1");
    expect(prismaMock.routineCompletion.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ patientId: "patient-1", routineId: "routine-1" }),
    }));
    expect(result.id).toBe("comp-1");
  });

  it("rejects routine operations for non-existent routines", async () => {
    prismaMock.routine.findFirst.mockResolvedValue(null);
    await expect(service.deactivateRoutine("patient-1", "missing")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("Phase 5 reminders", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a reminder linked to a routine", async () => {
    prismaMock.routine.findFirst.mockResolvedValue({ id: "routine-1", patientId: "patient-1" });
    prismaMock.reminder.create.mockResolvedValue({ id: "rem-1", routineId: "routine-1" });
    const result = await service.createReminder("patient-1", "routine-1", { title: "Take medicine", remindAt: "2024-01-01T09:00:00.000Z" });
    expect(prismaMock.reminder.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ routineId: "routine-1", title: "Take medicine" }),
    }));
    expect(result.id).toBe("rem-1");
  });

  it("lists reminders for a routine", async () => {
    prismaMock.routine.findFirst.mockResolvedValue({ id: "routine-1", patientId: "patient-1" });
    prismaMock.reminder.findMany.mockResolvedValue([{ id: "rem-1" }]);
    const result = await service.reminders("patient-1", "routine-1");
    expect(result).toHaveLength(1);
  });

  it("soft-deletes a reminder by deactivating it", async () => {
    prismaMock.routine.findFirst.mockResolvedValue({ id: "routine-1", patientId: "patient-1" });
    prismaMock.reminder.findFirst.mockResolvedValue({ id: "rem-1", routineId: "routine-1" });
    prismaMock.reminder.update.mockResolvedValue({ id: "rem-1", isActive: false });
    const result = await service.deactivateReminder("patient-1", "routine-1", "rem-1");
    expect(result.isActive).toBe(false);
  });

  it("rejects reminder operations when routine does not exist", async () => {
    prismaMock.routine.findFirst.mockResolvedValue(null);
    await expect(service.createReminder("patient-1", "missing", { title: "x", remindAt: "2024-01-01T09:00:00.000Z" })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("Phase 5 authorization rules", () => {
  it("only PATIENT and ADMIN can start sessions", () => {
    const next = vi.fn();
    requireRoles("PATIENT", "ADMIN")({ user: { id: "c-1", email: "c@test.com", role: "CAREGIVER" } } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("only DOCTOR and ADMIN can generate reports", () => {
    const next = vi.fn();
    requireRoles("DOCTOR", "ADMIN")({ user: { id: "p-1", email: "p@test.com", role: "PATIENT" } } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("CAREGIVER can read sessions and performance", () => {
    const next = vi.fn();
    requireRoles("PATIENT", "CAREGIVER", "DOCTOR", "ADMIN")({ user: { id: "c-1", email: "c@test.com", role: "CAREGIVER" } } as never, {} as never, next);
    expect(next).toHaveBeenCalledWith();
  });

  it("CAREGIVER can manage routines and reminders", () => {
    const next = vi.fn();
    requireRoles("PATIENT", "CAREGIVER", "ADMIN")({ user: { id: "c-1", email: "c@test.com", role: "CAREGIVER" } } as never, {} as never, next);
    expect(next).toHaveBeenCalledWith();
  });
});

