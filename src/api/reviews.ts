import { api } from "./client";

export interface ReviewDueData {
  total: number;
  byDomain: Record<string, number>;
  cards: Array<{
    activityKey: string;
    questionId: string;
    domain: string;
    easeFactor: number;
    interval: number;
  }>;
}

interface ReviewDueResponse {
  success: boolean;
  data: ReviewDueData;
}

export async function getDueReviews(patientId: string): Promise<ReviewDueData> {
  const res = await api.get<ReviewDueResponse>(`/patients/${patientId}/reviews/due`);
  return res.data;
}
