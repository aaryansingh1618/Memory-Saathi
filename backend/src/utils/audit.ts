import prisma from "../config/prisma.js";
import { AuditAction, Prisma } from "@prisma/client";

export interface AuditLogInput {
  userId?: string;
  action: AuditAction;
  entity: string;
  entityId: string;
  oldData?: Prisma.InputJsonValue;
  newData?: Prisma.InputJsonValue;
  ipAddress?: string;
  userAgent?: string;
}

export async function createAuditLog(input: AuditLogInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: input.userId,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        oldData: input.oldData ?? Prisma.JsonNull,
        newData: input.newData ?? Prisma.JsonNull,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      },
    });
  } catch (err) {
    // Don't throw - audit logging should not break the main operation
    console.error("Failed to create audit log:", err);
  }
}
