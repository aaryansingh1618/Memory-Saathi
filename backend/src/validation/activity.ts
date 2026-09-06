import { z } from "zod";

const domain = z.enum(["RECALL", "RECOGNITION", "ATTENTION", "ORIENTATION", "LANGUAGE"]);
const difficulty = z.enum(["GENTLE", "GUIDED", "FOCUSED"]);
const activityFields = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional().nullable(),
  icon: z.string().trim().max(500).optional().nullable(),
  cognitiveDomain: domain,
  difficulty,
  language: z.string().trim().min(2).max(10).optional(),
  estimatedMinutes: z.number().int().positive().max(240).optional().nullable(),
  isActive: z.boolean().optional(),
  metadata: z.record(z.unknown()).optional().nullable(),
});
const questionFields = z.object({
  question: z.string().trim().min(1).max(5000),
  options: z.array(z.string().trim().max(1000)).max(20).optional().nullable(),
  correctAnswer: z.string().trim().min(1).max(1000),
  mediaUrl: z.string().url().max(2048).optional().nullable(),
  order: z.number().int().min(0).max(10000).optional(),
  metadata: z.record(z.unknown()).optional().nullable(),
});

export const activityIdSchema = z.object({ params: z.object({ activityId: z.string().uuid() }) });
export const questionIdSchema = z.object({ params: z.object({ activityId: z.string().uuid(), questionId: z.string().uuid() }) });
export const createActivitySchema = z.object({ body: activityFields });
export const updateActivitySchema = z.object({ params: z.object({ activityId: z.string().uuid() }), body: activityFields.partial() });
export const createQuestionSchema = z.object({ params: z.object({ activityId: z.string().uuid() }), body: questionFields });
export const updateQuestionSchema = z.object({ params: z.object({ activityId: z.string().uuid(), questionId: z.string().uuid() }), body: questionFields.partial() });
