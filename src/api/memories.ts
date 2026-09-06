import { api } from "./client";

export interface Memory {
  id: string;
  patientId: string;
  type: "PEOPLE" | "PLACES" | "OBJECTS" | "EVENTS" | "PERSONAL_FACTS" | "ROUTINES";
  title: string;
  relationship?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  audioUrl?: string | null;
  metadata?: unknown;
  createdAt: string;
  updatedAt: string;
}

interface ListResponse { success: boolean; data: { memories: Memory[] } }
interface SingleResponse { success: boolean; data: { memory: Memory } }

export async function list(patientId: string): Promise<Memory[]> {
  const res = await api.get<ListResponse>(`/patients/${patientId}/memories`);
  return res.data.memories;
}

export async function create(patientId: string, data: {
  type: Memory["type"];
  title: string;
  relationship?: string;
  description?: string;
  imageUrl?: string;
}): Promise<Memory> {
  const res = await api.post<SingleResponse>(`/patients/${patientId}/memories`, data);
  return res.data.memory;
}

export async function update(patientId: string, id: string, data: Partial<{
  title: string;
  relationship: string;
  description: string;
  imageUrl: string;
}>): Promise<Memory> {
  const res = await api.patch<SingleResponse>(`/patients/${patientId}/memories/${id}`, data);
  return res.data.memory;
}

export async function remove(patientId: string, id: string): Promise<void> {
  await api.delete(`/patients/${patientId}/memories/${id}`);
}
