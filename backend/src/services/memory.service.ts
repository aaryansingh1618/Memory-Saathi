import prisma from "../config/prisma.js";
import type { Prisma } from "@prisma/client";
import { AppError } from "../utils/errors.js";

type MemoryCreateInput = Omit<Prisma.MemoryUncheckedCreateInput, "patientId" | "createdById">;

export async function createMemory(patientId: string, createdById: string, input: MemoryCreateInput) {
  return prisma.memory.create({ data: { ...input, patientId, createdById } });
}

export async function listMemories(patientId: string) {
  return prisma.memory.findMany({ where: { patientId }, orderBy: { createdAt: "desc" } });
}

export async function getMemory(patientId: string, id: string) {
  const memory = await prisma.memory.findFirst({ where: { id, patientId } });
  if (!memory) throw AppError.notFound("Memory not found");
  return memory;
}

export async function updateMemory(patientId: string, id: string, input: Prisma.MemoryUpdateInput) {
  await getMemory(patientId, id);
  return prisma.memory.update({ where: { id }, data: input });
}

export async function deleteMemory(patientId: string, id: string): Promise<void> {
  await getMemory(patientId, id);
  await prisma.memory.delete({ where: { id } });
}
