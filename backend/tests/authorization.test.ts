import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEnv } from "../src/config/env.js";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  caregiverPatient: { findUnique: vi.fn() },
  doctorPatient: { findUnique: vi.fn() },
  patientProfile: { findUnique: vi.fn() },
}));
vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import { authenticate, authorizePatientAccess, requireRoles } from "../src/middleware/auth.js";

const activePatient = { id: "patient-1", email: "patient@example.com", role: "PATIENT" as const, status: "ACTIVE" as const };
function token(id = "patient-1"): string { return jwt.sign({}, getEnv().JWT_SECRET, { subject: id, expiresIn: "1h" }); }
async function invoke(handler: ReturnType<typeof authorizePatientAccess>, user: { id: string; role: "PATIENT" | "CAREGIVER" | "DOCTOR" | "ADMIN" }, patientId: string) {
  const next = vi.fn();
  await handler({ user, params: { patientId } } as never, {} as never, next);
  return next;
}

describe("authentication and relationship authorization", () => {
  beforeEach(() => { vi.clearAllMocks(); prismaMock.patientProfile.findUnique.mockResolvedValue(null); });

  it("sets authenticated user context from a valid token", async () => {
    prismaMock.user.findUnique.mockResolvedValue(activePatient);
    const req = { headers: { authorization: `Bearer ${token()}` } } as never;
    const next = vi.fn();
    await authenticate(req, {} as never, next);
    expect(req.user).toEqual({ id: "patient-1", email: "patient@example.com", role: "PATIENT" });
    expect(next).toHaveBeenCalledWith();
  });

  it("rejects missing and invalid tokens", async () => {
    const missingNext = vi.fn();
    await authenticate({ headers: {} } as never, {} as never, missingNext);
    expect(missingNext.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
    const invalidNext = vi.fn();
    await authenticate({ headers: { authorization: "Bearer invalid" } } as never, {} as never, invalidNext);
    expect(invalidNext.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
  });

  it("rejects expired tokens", async () => {
    const expired = jwt.sign({}, getEnv().JWT_SECRET, { subject: "patient-1", expiresIn: "-1s" });
    const next = vi.fn();
    await authenticate({ headers: { authorization: `Bearer ${expired}` } } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
  });

  it("enforces required roles", () => {
    const next = vi.fn();
    requireRoles("ADMIN")({ user: activePatient } as never, {} as never, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("allows a patient only to their own resource", async () => {
    expect((await invoke(authorizePatientAccess(), { id: "patient-1", role: "PATIENT" }, "patient-1")).mock.calls[0]).toEqual([]);
    expect((await invoke(authorizePatientAccess(), { id: "patient-1", role: "PATIENT" }, "patient-2")).mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("allows caregivers only when a persisted link exists", async () => {
    prismaMock.caregiverPatient.findUnique.mockResolvedValue({ id: "link" });
    expect((await invoke(authorizePatientAccess(), { id: "caregiver-1", role: "CAREGIVER" }, "patient-1")).mock.calls[0]).toEqual([]);
    prismaMock.caregiverPatient.findUnique.mockResolvedValue(null);
    expect((await invoke(authorizePatientAccess(), { id: "caregiver-1", role: "CAREGIVER" }, "patient-1")).mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("allows doctors only through a persisted relationship or assignment", async () => {
    prismaMock.doctorPatient.findUnique.mockResolvedValue({ id: "link" });
    expect((await invoke(authorizePatientAccess(), { id: "doctor-1", role: "DOCTOR" }, "patient-1")).mock.calls[0]).toEqual([]);
    prismaMock.doctorPatient.findUnique.mockResolvedValue(null);
    prismaMock.patientProfile.findUnique.mockResolvedValue({ assignedDoctorId: "doctor-1" });
    expect((await invoke(authorizePatientAccess(), { id: "doctor-1", role: "DOCTOR" }, "patient-1")).mock.calls[0]).toEqual([]);
  });

  it("allows administrators", async () => {
    expect((await invoke(authorizePatientAccess(), { id: "admin-1", role: "ADMIN" }, "patient-1")).mock.calls[0]).toEqual([]);
  });
});
