import { z } from "zod";

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(12).max(128);

export const registerSchema = z.object({
  body: z.object({
    email,
    password,
    fullName: z.string().trim().min(1).max(120),
    role: z.enum(["PATIENT", "CAREGIVER"]).default("PATIENT"),
    phone: z.string().trim().min(3).max(32).optional(),
    language: z.string().trim().min(2).max(10).optional(),
  }),
});

export const loginSchema = z.object({ body: z.object({ email, password: z.string().min(1).max(128) }) });
