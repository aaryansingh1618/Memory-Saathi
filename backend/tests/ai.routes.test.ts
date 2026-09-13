import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEnv } from "../src/config/env.js";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  memory: { findMany: vi.fn() },
  routine: { findMany: vi.fn() },
  caregiverPatient: { findUnique: vi.fn() },
  doctorPatient: { findUnique: vi.fn() },
  patientProfile: { findUnique: vi.fn() },
}));

vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import { createApp } from "../src/app.js";

const patientId = "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
const activePatient = { id: patientId, email: "patient@example.com", role: "PATIENT" as const, status: "ACTIVE" as const, fullName: "Priya Sharma" };

function patientToken(id = patientId): string {
  return jwt.sign({}, getEnv().JWT_SECRET, { subject: id, expiresIn: "1h" });
}

describe("AI Routes: POST /patients/:patientId/ai/generate-questions", () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated request with 401", async () => {
    const res = await request(app)
      .post(`/patients/${patientId}/ai/generate-questions`)
      .send({ activityKey: "family-recall" });

    expect(res.status).toBe(401);
  });

  it("rejects unauthorized patient access with 403", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "other-patient",
      email: "other@example.com",
      role: "PATIENT",
      status: "ACTIVE",
    });

    const res = await request(app)
      .post(`/patients/${patientId}/ai/generate-questions`)
      .set("Authorization", `Bearer ${patientToken("other-patient")}`)
      .send({ activityKey: "family-recall" });

    expect(res.status).toBe(403);
  });

  it("validates request body and rejects missing activityKey with 400", async () => {
    prismaMock.user.findUnique.mockResolvedValue(activePatient);

    const res = await request(app)
      .post(`/patients/${patientId}/ai/generate-questions`)
      .set("Authorization", `Bearer ${patientToken()}`)
      .send({});

    expect(res.status).toBe(400);
  });

  it("generates questions successfully for authorized patient with 200", async () => {
    prismaMock.user.findUnique.mockResolvedValue(activePatient);
    prismaMock.memory.findMany.mockResolvedValue([
      {
        id: "m-1",
        title: "Rahul",
        relationship: "Son",
        description: "Son who calls daily",
        type: "PEOPLE",
        imageUrl: null,
      },
    ]);
    prismaMock.routine.findMany.mockResolvedValue([]);

    const res = await request(app)
      .post(`/patients/${patientId}/ai/generate-questions`)
      .set("Authorization", `Bearer ${patientToken()}`)
      .send({
        activityKey: "family-recall",
        difficulty: "GUIDED",
        count: 2,
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.activityKey).toBe("family-recall");
    expect(res.body.data.questions).toHaveLength(2);
    expect(res.body.data.questions[0].options.length).toBe(4);
  });
});
