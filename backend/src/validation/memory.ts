import { z } from "zod";

const memoryType = z.enum(["PEOPLE", "PLACES", "OBJECTS", "EVENTS", "PERSONAL_FACTS", "ROUTINES"]);
const imageOrUrl = z.string().max(5000000);
const fields = z.object({
  type: memoryType,
  title: z.string().trim().min(1).max(200),
  relationship: z.string().trim().max(100).optional().nullable(),
  description: z.string().trim().max(5000).optional().nullable(),
  imageUrl: imageOrUrl.optional().nullable(),
  audioUrl: imageOrUrl.optional().nullable(),
  metadata: z.record(z.unknown()).optional().nullable(),
});

export const patientParamsSchema = z.object({ params: z.object({ patientId: z.string().uuid() }) });
export const memoryParamsSchema = z.object({ params: z.object({ patientId: z.string().uuid(), memoryId: z.string().uuid() }) });
export const createMemorySchema = z.object({ params: z.object({ patientId: z.string().uuid() }), body: fields });
export const updateMemorySchema = z.object({ params: z.object({ patientId: z.string().uuid(), memoryId: z.string().uuid() }), body: fields.partial() });
