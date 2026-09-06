import { api } from "./client";

export interface PerformanceRecord {
  id: string;
  patientId: string;
  sessionId?: string | null;
  cognitiveDomain: "RECALL" | "RECOGNITION" | "ATTENTION" | "ORIENTATION" | "LANGUAGE";
  score: number;
  source: string;
  recordedAt: string;
  metadata?: unknown;
}

interface ListResponse { success: boolean; data: { performance: PerformanceRecord[] } }

export async function list(patientId: string): Promise<PerformanceRecord[]> {
  const res = await api.get<ListResponse>(`/patients/${patientId}/performance`);
  return res.data.performance;
}
