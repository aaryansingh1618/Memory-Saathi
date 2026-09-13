import { z } from "zod";

const email = z.string().trim().toLowerCase().email("Please enter a valid email address").max(254);
const password = z.string().min(6, "Password must be at least 6 characters").max(128);
const loginIdentifier = z.string().trim().min(2, "Please enter your email, mobile, or Patient ID").max(254);

export const registerSchema = z.object({
  body: z.object({
    email,
    password,
    fullName: z.string().trim().min(1, "Full name is required").max(120),
    role: z.enum(["PATIENT", "CAREGIVER"]).default("PATIENT"),
    phone: z.string().trim().min(3).max(32).optional(),
    language: z.string().trim().min(2).max(10).optional(),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email: loginIdentifier,
    password: z.string().min(1, "Password is required").max(128),
  }),
});
