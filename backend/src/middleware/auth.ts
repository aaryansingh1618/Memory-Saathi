import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";
import { getEnv } from "../config/env.js";
import prisma from "../config/prisma.js";
import { AppError } from "../utils/errors.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

interface AccessTokenPayload extends jwt.JwtPayload {
  sub: string;
}

function getBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw AppError.unauthorized("Authentication is required");
  const token = header.slice("Bearer ".length).trim();
  if (!token) throw AppError.unauthorized("Authentication is required");
  return token;
}

export async function authenticate(req: AuthRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const decoded = jwt.verify(getBearerToken(req), getEnv().JWT_SECRET);
    if (typeof decoded === "string" || typeof decoded.sub !== "string") {
      throw AppError.unauthorized("Invalid access token");
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: { id: true, email: true, role: true, status: true },
    });
    if (!user || user.status !== "ACTIVE") throw AppError.unauthorized("Authentication is required");

    req.user = { id: user.id, email: user.email, role: user.role };
    next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    if (error instanceof jwt.TokenExpiredError || error instanceof jwt.JsonWebTokenError) {
      return next(AppError.unauthorized("Invalid or expired access token"));
    }
    next(error);
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(AppError.unauthorized("Authentication is required"));
    if (!roles.includes(req.user.role)) return next(AppError.forbidden("Insufficient permissions"));
    next();
  };
}

export const authorize = requireRoles;

/** Enforces ownership or a persisted caregiver/doctor relationship for a patient user id. */
export function authorizePatientAccess(patientIdParam = "patientId") {
  return async (req: AuthRequest, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) throw AppError.unauthorized("Authentication is required");
      const patientId = req.params[patientIdParam];
      if (!patientId) throw AppError.badRequest(`Missing ${patientIdParam}`);
      if (req.user.role === "ADMIN" || (req.user.role === "PATIENT" && req.user.id === patientId)) return next();
      if (req.user.role === "CAREGIVER") {
        const link = await prisma.caregiverPatient.findUnique({
          where: { caregiverId_patientId: { caregiverId: req.user.id, patientId } },
          select: { id: true },
        });
        if (link) return next();
      }
      if (req.user.role === "DOCTOR") {
        const [link, profile] = await Promise.all([
          prisma.doctorPatient.findUnique({
            where: { doctorId_patientId: { doctorId: req.user.id, patientId } },
            select: { id: true },
          }),
          prisma.patientProfile.findUnique({ where: { userId: patientId }, select: { assignedDoctorId: true } }),
        ]);
        if (link || profile?.assignedDoctorId === req.user.id) return next();
      }
      next(AppError.forbidden("You are not authorized to access this patient's data"));
    } catch (error) {
      next(error);
    }
  };
}
