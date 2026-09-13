import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  performanceRecord: { findMany: vi.fn() },
  cognitiveAlert: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import * as cognitiveService from "../src/services/cognitive-analysis.service.js";

describe("Cognitive Decline Early Warning Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips domain when insufficient data points are available (< 3 records)", async () => {
    prismaMock.performanceRecord.findMany.mockResolvedValue([{ score: 80 }]);

    const alerts = await cognitiveService.analyzeDecline("patient-1");
    expect(alerts).toHaveLength(0);
    expect(prismaMock.cognitiveAlert.create).not.toHaveBeenCalled();
  });

  it("detects significant decline (> 15%) and creates a CognitiveAlert with severity", async () => {
    // Return 3 recent records with average 50
    prismaMock.performanceRecord.findMany
      .mockResolvedValueOnce([{ score: 50 }, { score: 50 }, { score: 50 }]) // recent RECALL
      .mockResolvedValueOnce([{ score: 85 }, { score: 85 }, { score: 85 }]); // previous RECALL (85 -> 50 = ~41% decline -> CRITICAL)

    // For other domains, return empty
    prismaMock.performanceRecord.findMany.mockResolvedValue([]);
    prismaMock.cognitiveAlert.findFirst.mockResolvedValue(null);
    prismaMock.cognitiveAlert.create.mockResolvedValue({ id: "alert-1" });

    const alerts = await cognitiveService.analyzeDecline("patient-1");

    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0].domain).toBe("RECALL");
    expect(alerts[0].severity).toBe("CRITICAL");
    expect(prismaMock.cognitiveAlert.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          patientId: "patient-1",
          domain: "RECALL",
          severity: "CRITICAL",
        }),
      })
    );
  });

  it("does not trigger alert if decline is below 15% threshold", async () => {
    prismaMock.performanceRecord.findMany
      .mockResolvedValueOnce([{ score: 80 }, { score: 80 }, { score: 80 }]) // recent
      .mockResolvedValueOnce([{ score: 85 }, { score: 85 }, { score: 85 }]); // previous (85 -> 80 = ~5.8% decline)

    prismaMock.performanceRecord.findMany.mockResolvedValue([]);

    const alerts = await cognitiveService.analyzeDecline("patient-1");
    expect(alerts).toHaveLength(0);
    expect(prismaMock.cognitiveAlert.create).not.toHaveBeenCalled();
  });

  it("acknowledges an alert properly", async () => {
    prismaMock.cognitiveAlert.update.mockResolvedValue({
      id: "alert-1",
      isAcknowledged: true,
      acknowledgedBy: "Dr. Sharma",
    });

    const res = await cognitiveService.acknowledgeAlert("alert-1", "Dr. Sharma");
    expect(res.isAcknowledged).toBe(true);
    expect(prismaMock.cognitiveAlert.update).toHaveBeenCalledWith({
      where: { id: "alert-1" },
      data: expect.objectContaining({
        isAcknowledged: true,
        acknowledgedBy: "Dr. Sharma",
      }),
    });
  });
});
