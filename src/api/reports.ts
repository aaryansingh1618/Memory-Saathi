import { api } from "./client";

export interface Report {
  id: string;
  patientId: string;
  generatedBy: string;
  type: string;
  content: unknown;
  pdfUrl?: string | null;
  createdAt: string;
}

interface ListResponse { success: boolean; data: { reports: Report[] } }
interface SingleResponse { success: boolean; data: { report: Report } }

export async function list(patientId: string): Promise<Report[]> {
  const res = await api.get<ListResponse>(`/patients/${patientId}/reports`);
  return res.data.reports;
}

export async function generate(patientId: string): Promise<Report> {
  const res = await api.post<SingleResponse>(`/patients/${patientId}/reports`);
  return res.data.report;
}
