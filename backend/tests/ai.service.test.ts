import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  memory: { findMany: vi.fn() },
  routine: { findMany: vi.fn() },
}));

vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import * as aiService from "../src/services/ai.service.js";

describe("AI Game Question Generation Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws 404 if patient is not found", async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);

    await expect(
      aiService.generateGameQuestions({
        patientId: "patient-123",
        activityKey: "family-recall",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("generates personalized family recall questions from patient memories", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "patient-1",
      fullName: "Priya Sharma",
    });

    prismaMock.memory.findMany.mockResolvedValue([
      {
        id: "mem-1",
        title: "Aashish",
        relationship: "Son",
        description: "Son who visits on Sundays",
        type: "PEOPLE",
        imageUrl: null,
      },
      {
        id: "mem-2",
        title: "Sunita",
        relationship: "Daughter",
        description: "Daughter living in Mumbai",
        type: "PEOPLE",
        imageUrl: null,
      },
    ]);

    prismaMock.routine.findMany.mockResolvedValue([]);

    const questions = await aiService.generateGameQuestions({
      patientId: "patient-1",
      activityKey: "family-recall",
      difficulty: "GUIDED",
      count: 2,
    });

    expect(questions).toHaveLength(2);
    expect(questions[0].activityKey).toBe("family-recall");
    expect(questions[0].options).toContain(questions[0].correctAnswer);
    expect(questions[0].options.length).toBe(4);
    expect(questions[0].source).toBe("memory_bank_synthesis");
    // Verify one of the questions is about Aashish or Sunita
    const allAnswers = questions.map((q) => q.correctAnswer);
    expect(allAnswers.some((ans) => ans.includes("Aashish"))).toBe(true);
  });

  it("generates 3 options for GENTLE difficulty and 4 options for GUIDED", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "patient-1",
      fullName: "Priya Sharma",
    });
    prismaMock.memory.findMany.mockResolvedValue([]);
    prismaMock.routine.findMany.mockResolvedValue([]);

    const gentleQs = await aiService.generateGameQuestions({
      patientId: "patient-1",
      activityKey: "family-recall",
      difficulty: "GENTLE",
      count: 1,
    });
    expect(gentleQs[0].options.length).toBe(3);

    const guidedQs = await aiService.generateGameQuestions({
      patientId: "patient-1",
      activityKey: "family-recall",
      difficulty: "GUIDED",
      count: 1,
    });
    expect(guidedQs[0].options.length).toBe(4);
  });

  it("generates who-is-this questions with narrative clues", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "patient-1",
      fullName: "Priya Sharma",
    });
    prismaMock.memory.findMany.mockResolvedValue([
      {
        id: "mem-1",
        title: "Dr. Deepak",
        relationship: "Doctor",
        description: "The caring physician at Apollo clinic",
        type: "PEOPLE",
        imageUrl: null,
      },
    ]);
    prismaMock.routine.findMany.mockResolvedValue([]);

    const questions = await aiService.generateGameQuestions({
      patientId: "patient-1",
      activityKey: "who-is-this",
      count: 1,
    });

    expect(questions).toHaveLength(1);
    expect(questions[0].question).toBe("Who is this person?");
    expect(questions[0].correctAnswer).toContain("Dr. Deepak");
    expect(questions[0].clue).toContain("Apollo clinic");
  });

  it("generates daily-orientation questions grounded in real-time context", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "patient-1",
      fullName: "Priya Sharma",
    });
    prismaMock.memory.findMany.mockResolvedValue([]);
    prismaMock.routine.findMany.mockResolvedValue([]);

    const questions = await aiService.generateGameQuestions({
      patientId: "patient-1",
      activityKey: "daily-orientation",
      count: 4,
    });

    expect(questions.length).toBeGreaterThanOrEqual(3);
    const dayQ = questions.find((q) => q.question.includes("What day is it"));
    expect(dayQ).toBeDefined();
    expect(dayQ?.options).toContain(dayQ?.correctAnswer);
  });

  it("generates routine-next questions based on patient's real scheduled routines", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "patient-1",
      fullName: "Priya Sharma",
    });
    prismaMock.memory.findMany.mockResolvedValue([]);
    prismaMock.routine.findMany.mockResolvedValue([
      { id: "r-1", title: "Morning Tea", description: null },
      { id: "r-2", title: "Blood Pressure Check", description: null },
      { id: "r-3", title: "Lunch", description: null },
    ]);

    const questions = await aiService.generateGameQuestions({
      patientId: "patient-1",
      activityKey: "routine-next",
      count: 2,
    });

    expect(questions.length).toBeGreaterThanOrEqual(1);
    expect(questions[0].question).toContain("Morning Tea");
    expect(questions[0].correctAnswer).toBe("Blood Pressure Check");
  });

  describe("Role-Aware AI Chatbot Assistant", () => {
    it("provides warm reassuring guidance for patient queries about games and time", async () => {
      const gameRes = await aiService.generateChatResponse({
        role: "PATIENT",
        message: "Game kaise khele?",
      });
      expect(gameRes.reply).toContain("Activities");
      expect(gameRes.suggestedQuestions.length).toBeGreaterThan(0);

      const timeRes = await aiService.generateChatResponse({
        role: "PATIENT",
        message: "Aaj kaunsa din hai?",
      });
      expect(timeRes.reply).toContain("Aaj");
      expect(timeRes.reply).toContain("surakshit");
    });

    it("provides evidence-based clinical caregiving advice for sundowning and agitation", async () => {
      const sundownRes = await aiService.generateChatResponse({
        role: "CAREGIVER",
        message: "Sundowning me patient agitated ho jaye toh kya kare?",
      });
      expect(sundownRes.reply).toContain("Sundowning");
      expect(sundownRes.reply).toContain("light");

      const agitationRes = await aiService.generateChatResponse({
        role: "CAREGIVER",
        message: "Patient bohot gussa aur zidd kar rahe hain",
      });
      expect(agitationRes.reply).toContain("Validation Therapy");
      expect(agitationRes.reply).toContain("behas");
    });

    it("provides structured clinical metric guidance for doctors", async () => {
      const alertRes = await aiService.generateChatResponse({
        role: "DOCTOR",
        message: "14 day decline alert drop interpret kare",
      });
      expect(alertRes.reply).toContain("Sliding Window");
      expect(alertRes.reply).toContain("CRITICAL");

      const domainRes = await aiService.generateChatResponse({
        role: "DOCTOR",
        message: "Cognitive domain mapping bataye",
      });
      expect(domainRes.reply).toContain("Hippocampal");
    });

    it("returns distinct tailored suggestions per role", () => {
      const patientSugg = aiService.getRoleDefaultSuggestions("PATIENT");
      const caregiverSugg = aiService.getRoleDefaultSuggestions("CAREGIVER");
      const doctorSugg = aiService.getRoleDefaultSuggestions("DOCTOR");

      expect(patientSugg).toContain("Game kaise khele?");
      expect(caregiverSugg).toContain("Sundowning (shaam ki bechaini) me kya kare?");
      expect(doctorSugg).toContain("Domain score drop ka interpretation bataye");
    });
  });
});
