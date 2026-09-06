import { api } from "./client";

export interface Session {
  id: string;
  patientId: string;
  activityId: string;
  status: "IN_PROGRESS" | "COMPLETED" | "ABANDONED";
  score?: number | null;
  difficulty: "GENTLE" | "GUIDED" | "FOCUSED";
  durationSeconds?: number | null;
  hintsUsed: number;
  language: string;
  startedAt: string;
  completedAt?: string | null;
  metadata?: unknown;
  activity?: { id: string; key: string; name: string; cognitiveDomain: string };
}

interface ListResponse { success: boolean; data: { sessions: Session[] } }
interface SingleResponse { success: boolean; data: { session: Session } }

export async function start(patientId: string, data: {
  activityId: string;
  difficulty: "GENTLE" | "GUIDED" | "FOCUSED";
  language?: string;
}): Promise<Session> {
  const res = await api.post<SingleResponse>(`/patients/${patientId}/sessions`, data);
  return res.data.session;
}

export async function listSessions(patientId: string): Promise<Session[]> {
  const res = await api.get<ListResponse>(`/patients/${patientId}/sessions`);
  return res.data.sessions;
}

export async function get(patientId: string, id: string): Promise<Session> {
  const res = await api.get<SingleResponse>(`/patients/${patientId}/sessions/${id}`);
  return res.data.session;
}

export async function complete(patientId: string, id: string): Promise<Session> {
  const res = await api.post<SingleResponse>(`/patients/${patientId}/sessions/${id}/complete`);
  return res.data.session;
}

export async function abandon(patientId: string, id: string): Promise<Session> {
  const res = await api.post<SingleResponse>(`/patients/${patientId}/sessions/${id}/abandon`);
  return res.data.session;
}
