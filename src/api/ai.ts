import { api } from "./client";

export interface GeneratedQuestion {
  id: string;
  activityKey: string;
  question: string;
  options: string[];
  correctAnswer: string;
  hint?: string;
  face?: string;
  clue?: string;
  mediaUrl?: string | null;
  metadata?: Record<string, unknown>;
  source: "gemini" | "memory_bank_synthesis";
}

interface GenerateResponse {
  success: boolean;
  data: {
    patientId: string;
    activityKey: string;
    count: number;
    questions: GeneratedQuestion[];
  };
}

export async function generateGameQuestions(
  patientId: string,
  activityKey: string,
  difficulty: "GENTLE" | "GUIDED" | "FOCUSED" = "GUIDED",
  count = 4,
  language = "EN"
): Promise<GeneratedQuestion[]> {
  const res = await api.post<GenerateResponse>(`/patients/${patientId}/ai/generate-questions`, {
    activityKey,
    difficulty,
    count,
    language,
  });
  return res.data.questions;
}

export interface ChatMessage {
  sender: "user" | "bot";
  text: string;
}

export interface ChatResponseData {
  reply: string;
  suggestedQuestions: string[];
  source: "gemini" | "knowledge_engine";
}

interface ChatApiResponse {
  success: boolean;
  data: ChatResponseData;
}

export async function sendChatMessage(params: {
  message: string;
  role: "PATIENT" | "CAREGIVER" | "DOCTOR";
  patientId?: string;
  language?: string;
  history?: ChatMessage[];
}): Promise<ChatResponseData> {
  const endpoint = params.patientId ? `/patients/${params.patientId}/ai/chat` : `/ai/chat`;
  const res = await api.post<ChatApiResponse>(endpoint, {
    message: params.message,
    role: params.role,
    language: params.language || "EN",
    history: params.history || [],
  });
  return res.data;
}
