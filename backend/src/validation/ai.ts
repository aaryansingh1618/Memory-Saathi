import { z } from "zod";

const uuid = z.string().uuid();
const difficulty = z.enum(["GENTLE", "GUIDED", "FOCUSED"]);

export const generateQuestionsSchema = z.object({
  params: z.object({
    patientId: uuid,
  }),
  body: z.object({
    activityKey: z.string().trim().min(1).max(100),
    difficulty: difficulty.optional().default("GUIDED"),
    language: z.string().trim().min(2).max(10).optional().default("EN"),
    count: z.number().int().min(1).max(10).optional().default(4),
  }),
});

export type GenerateQuestionsInput = z.infer<typeof generateQuestionsSchema>;

export const chatSchema = z.object({
  params: z.object({
    patientId: uuid.optional(),
  }).optional(),
  body: z.object({
    message: z.string().trim().min(1).max(2000),
    role: z.enum(["PATIENT", "CAREGIVER", "DOCTOR"]),
    language: z.string().trim().min(2).max(10).optional().default("EN"),
    history: z.array(z.object({
      sender: z.enum(["user", "bot"]),
      text: z.string().trim().max(2000),
    })).optional().default([]),
  }),
});

export type ChatInput = z.infer<typeof chatSchema>;
