import { api } from "./client";

export interface BackendActivity {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  cognitiveDomain: "RECALL" | "RECOGNITION" | "ATTENTION" | "ORIENTATION" | "LANGUAGE";
  difficulty: "GENTLE" | "GUIDED" | "FOCUSED";
  language: string;
  estimatedMinutes?: number | null;
  isActive: boolean;
  metadata?: unknown;
  createdAt: string;
  updatedAt: string;
}

interface ListResponse { success: boolean; data: { activities: BackendActivity[] } }
interface SingleResponse { success: boolean; data: { activity: BackendActivity } }

export async function list(): Promise<BackendActivity[]> {
  const res = await api.get<ListResponse>("/activities");
  return res.data.activities;
}

export async function get(id: string): Promise<BackendActivity> {
  const res = await api.get<SingleResponse>(`/activities/${id}`);
  return res.data.activity;
}
