import { api } from "./client";

export interface CognitiveAlertItem {
  id: string;
  patientId: string;
  domain: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  currentAvg: number;
  previousAvg: number;
  declinePercent: number;
  windowDays: number;
  message: string;
  isAcknowledged: boolean;
  acknowledgedBy?: string | null;
  acknowledgedAt?: string | null;
  createdAt: string;
}

interface AlertListResponse {
  success: boolean;
  data: { alerts: CognitiveAlertItem[] };
}

interface AlertAckResponse {
  success: boolean;
  data: { alert: CognitiveAlertItem };
}

export async function listAlerts(patientId: string): Promise<CognitiveAlertItem[]> {
  const res = await api.get<AlertListResponse>(`/patients/${patientId}/alerts`);
  return res.data.alerts;
}

export async function acknowledgeAlert(patientId: string, alertId: string): Promise<CognitiveAlertItem> {
  const res = await api.post<AlertAckResponse>(`/patients/${patientId}/alerts/${alertId}/ack`);
  return res.data.alert;
}
