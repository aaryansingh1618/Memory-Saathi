import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";
import { getEnv } from "../config/env.js";
import prisma from "../config/prisma.js";
import { AppError } from "../utils/errors.js";

const PASSWORD_ROUNDS = 12;

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  language: string;
}

export interface RegistrationInput {
  email: string; password: string; fullName: string; role: "PATIENT" | "CAREGIVER"; phone?: string; language?: string;
}

function toAuthUser(user: AuthUser): AuthUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    language: user.language,
  };
}

function issueAccessToken(user: AuthUser): string {
  const env = getEnv();
  const options: jwt.SignOptions = {
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  };
  return jwt.sign({ role: user.role }, env.JWT_SECRET, options);
}

export async function register(input: RegistrationInput): Promise<{ user: AuthUser; accessToken: string }> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw AppError.conflict("Unable to register with these details");
  const passwordHash = await bcrypt.hash(input.password, PASSWORD_ROUNDS);
  try {
    const user = await prisma.user.create({
      data: { email, passwordHash, fullName: input.fullName.trim(), role: input.role, phone: input.phone, language: input.language ?? "EN" },
      select: { id: true, email: true, fullName: true, role: true, language: true },
    });
    return { user: toAuthUser(user), accessToken: issueAccessToken(user) };
  } catch (error) {
    if (isUniqueConstraint(error)) throw AppError.conflict("Unable to register with these details");
    throw error;
  }
}

export async function login(emailInput: string, password: string): Promise<{ user: AuthUser; accessToken: string }> {
  const user = await prisma.user.findUnique({ where: { email: emailInput.trim().toLowerCase() } });
  if (!user || user.status !== "ACTIVE" || !(await bcrypt.compare(password, user.passwordHash))) {
    throw AppError.unauthorized("Invalid email or password");
  }
  const safeUser = toAuthUser(user);
  return { user: safeUser, accessToken: issueAccessToken(safeUser) };
}

function isUniqueConstraint(error: unknown): error is { code: string } {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "P2002";
}
