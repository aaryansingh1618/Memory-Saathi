import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const prismaMock = vi.hoisted(() => ({
  memory: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
  activity: { create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  activityQuestion: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import * as activities from "../src/services/activity.service.js";
import * as memories from "../src/services/memory.service.js";
import { requireRoles } from "../src/middleware/auth.js";
import { createActivitySchema, createQuestionSchema } from "../src/validation/activity.js";
import { createMemorySchema } from "../src/validation/memory.js";

describe("Phase 4 memory bank", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a caregiver memory with server-owned patient and creator ids", async () => {
    prismaMock.memory.create.mockResolvedValue({ id: "memory-1" });
    await memories.createMemory("patient-1", "caregiver-1", { type: "PEOPLE", title: "Mother" });
    expect(prismaMock.memory.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ patientId: "patient-1", createdById: "caregiver-1" }) }));
  });

  it("lists only the requested patient's memories", async () => {
    prismaMock.memory.findMany.mockResolvedValue([]);
    await memories.listMemories("patient-1");
    expect(prismaMock.memory.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { patientId: "patient-1" } }));
  });

  it("updates and deletes only a memory belonging to the authorized patient", async () => {
    prismaMock.memory.findFirst.mockResolvedValue({ id: "memory-1" });
    prismaMock.memory.update.mockResolvedValue({ id: "memory-1", title: "Updated" });
    await memories.updateMemory("patient-1", "memory-1", { title: "Updated" });
    expect(prismaMock.memory.findFirst).toHaveBeenCalledWith({ where: { id: "memory-1", patientId: "patient-1" } });
    await memories.deleteMemory("patient-1", "memory-1");
    expect(prismaMock.memory.delete).toHaveBeenCalledWith({ where: { id: "memory-1" } });
  });

  it("rejects invalid memory input", () => {
    expect(() => createMemorySchema.parse({ params: { patientId: "bad" }, body: { type: "PEOPLE", title: "" } })).toThrow(z.ZodError);
  });

  it("does not grant doctors memory write permission", () => {
    const next = vi.fn();
    requireRoles("CAREGIVER", "ADMIN")({ user: { id: "doctor-1", email: "d@example.com", role: "DOCTOR" } } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });
});

describe("Phase 4 activity library", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates activities and lists active activities", async () => {
    prismaMock.activity.create.mockResolvedValue({ id: "activity-1" });
    prismaMock.activity.findMany.mockResolvedValue([]);
    await activities.createActivity({ key: "family-recall", name: "Family Recall", cognitiveDomain: "RECALL", difficulty: "GENTLE" });
    await activities.listActivities();
    expect(prismaMock.activity.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isActive: true } }));
  });

  it("deactivates instead of deleting activities", async () => {
    prismaMock.activity.findUnique.mockResolvedValue({ id: "activity-1" });
    prismaMock.activity.update.mockResolvedValue({ id: "activity-1", isActive: false });
    await activities.deactivateActivity("activity-1");
    expect(prismaMock.activity.update).toHaveBeenCalledWith({ where: { id: "activity-1" }, data: { isActive: false } });
  });

  it("manages activity content only after activity lookup", async () => {
    prismaMock.activity.findUnique.mockResolvedValue({ id: "activity-1" });
    prismaMock.activityQuestion.create.mockResolvedValue({ id: "question-1" });
    await activities.createQuestion("activity-1", { question: "Who is this?", correctAnswer: "Mother" });
    expect(prismaMock.activityQuestion.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ activityId: "activity-1" }) }));
  });

  it("requires admin for activity and content changes", () => {
    const next = vi.fn();
    requireRoles("ADMIN")({ user: { id: "caregiver-1", email: "c@example.com", role: "CAREGIVER" } } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("rejects invalid activity and content input", () => {
    expect(() => createActivitySchema.parse({ body: { key: "Invalid Key", name: "", cognitiveDomain: "RECALL", difficulty: "GENTLE" } })).toThrow(z.ZodError);
    expect(() => createQuestionSchema.parse({ params: { activityId: "bad" }, body: { question: "", correctAnswer: "" } })).toThrow(z.ZodError);
  });
});
