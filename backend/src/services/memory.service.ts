import prisma from "../config/prisma.js";
import type { Prisma } from "@prisma/client";
import { AppError } from "../utils/errors.js";

type MemoryCreateInput = Omit<Prisma.MemoryUncheckedCreateInput, "patientId" | "createdById">;

// Fallback in-memory store when PostgreSQL is offline or unreachable
const memoryFallbackStore = new Map<string, any[]>();

const INITIAL_DEMO_MEMORIES = [
  {
    id: "demo-mem-1",
    patientId: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
    type: "PEOPLE",
    title: "Aarav Sharma",
    relationship: "Son",
    description: "Eldest son who visits on weekends",
    imageUrl: null,
    audioUrl: null,
    metadata: null,
    createdById: "caregiver-1",
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
  },
  {
    id: "demo-mem-2",
    patientId: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
    type: "PLACES",
    title: "Shimla Summer House",
    relationship: null,
    description: "Family holiday home visited in 1985",
    imageUrl: null,
    audioUrl: null,
    metadata: null,
    createdById: "caregiver-1",
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
  {
    id: "demo-mem-3",
    patientId: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
    type: "OBJECTS",
    title: "Brass Tea Kettle",
    relationship: null,
    description: "Grandmother's vintage heirloom kettle",
    imageUrl: null,
    audioUrl: null,
    metadata: null,
    createdById: "caregiver-1",
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
  {
    id: "demo-mem-4",
    patientId: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
    type: "EVENTS",
    title: "Diwali 2020 Celebration",
    relationship: null,
    description: "Lighting diyas with family",
    imageUrl: null,
    audioUrl: null,
    metadata: null,
    createdById: "caregiver-1",
    createdAt: new Date(Date.now() - 86400000).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
  },
];

function getStoreForPatient(patientId: string): any[] {
  if (!memoryFallbackStore.has(patientId)) {
    memoryFallbackStore.set(patientId, INITIAL_DEMO_MEMORIES.map(m => ({ ...m, patientId })));
  }
  return memoryFallbackStore.get(patientId)!;
}

export async function createMemory(patientId: string, createdById: string, input: MemoryCreateInput) {
  try {
    return await prisma.memory.create({ data: { ...input, patientId, createdById } });
  } catch (error: any) {
    console.warn("[Memories] Database unavailable, saving to fallback store:", error?.message);
    const store = getStoreForPatient(patientId);
    const newMem = {
      id: "mem-" + Date.now() + "-" + Math.random().toString(36).substring(2, 7),
      patientId,
      createdById,
      ...input,
      relationship: input.relationship ?? null,
      description: input.description ?? null,
      imageUrl: input.imageUrl ?? null,
      audioUrl: input.audioUrl ?? null,
      metadata: input.metadata ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    store.unshift(newMem);
    return newMem;
  }
}

export async function listMemories(patientId: string) {
  try {
    const list = await prisma.memory.findMany({ where: { patientId }, orderBy: { createdAt: "desc" } });
    if (list && list.length > 0) return list;
    return getStoreForPatient(patientId);
  } catch (error: any) {
    console.warn("[Memories] Database unavailable, listing from fallback store:", error?.message);
    return getStoreForPatient(patientId);
  }
}

export async function getMemory(patientId: string, id: string) {
  try {
    const memory = await prisma.memory.findFirst({ where: { id, patientId } });
    if (!memory) throw AppError.notFound("Memory not found");
    return memory;
  } catch (error: any) {
    if (error instanceof AppError) throw error;
    const store = getStoreForPatient(patientId);
    const found = store.find(m => m.id === id);
    if (!found) throw AppError.notFound("Memory not found");
    return found;
  }
}

export async function updateMemory(patientId: string, id: string, input: Prisma.MemoryUpdateInput) {
  try {
    await getMemory(patientId, id);
    return await prisma.memory.update({ where: { id }, data: input });
  } catch (error: any) {
    if (error instanceof AppError) throw error;
    const store = getStoreForPatient(patientId);
    const idx = store.findIndex(m => m.id === id);
    if (idx === -1) throw AppError.notFound("Memory not found");
    store[idx] = { ...store[idx], ...input, updatedAt: new Date().toISOString() };
    return store[idx];
  }
}

export async function deleteMemory(patientId: string, id: string): Promise<void> {
  try {
    await getMemory(patientId, id);
    await prisma.memory.delete({ where: { id } });
  } catch (error: any) {
    if (error instanceof AppError) throw error;
    const store = getStoreForPatient(patientId);
    const idx = store.findIndex(m => m.id === id);
    if (idx !== -1) store.splice(idx, 1);
  }
}
