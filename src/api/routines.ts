import { api } from "./client";

export interface Routine {
  id: string;
  patientId: string;
  title: string;
  description?: string | null;
  timeOfDay: string;
  recurrence: "DAILY" | "WEEKLY" | "MONTHLY" | "ONCE";
  recurrenceDays?: number[] | null;
  isActive: boolean;
  createdById?: string | null;
  createdAt: string;
  updatedAt: string;
  reminders?: Reminder[];
}

export interface Reminder {
  id: string;
  routineId: string;
  title: string;
  message?: string | null;
  remindAt: string;
  recurrence: "DAILY" | "WEEKLY" | "MONTHLY" | "ONCE";
  isActive: boolean;
  isVoiceEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

interface RoutineListResponse { success: boolean; data: { routines: Routine[] } }
interface RoutineSingleResponse { success: boolean; data: { routine: Routine } }
interface ReminderListResponse { success: boolean; data: { reminders: Reminder[] } }
interface ReminderSingleResponse { success: boolean; data: { reminder: Reminder } }

// Routines
export async function listRoutines(patientId: string): Promise<Routine[]> {
  const res = await api.get<RoutineListResponse>(`/patients/${patientId}/routines`);
  return res.data.routines;
}

export async function createRoutine(patientId: string, data: {
  title: string;
  description?: string;
  timeOfDay: string;
  recurrence?: Routine["recurrence"];
}): Promise<Routine> {
  const res = await api.post<RoutineSingleResponse>(`/patients/${patientId}/routines`, data);
  return res.data.routine;
}

export async function updateRoutine(patientId: string, id: string, data: Partial<{
  title: string;
  description: string;
  timeOfDay: string;
  recurrence: Routine["recurrence"];
  isActive: boolean;
}>): Promise<Routine> {
  const res = await api.patch<RoutineSingleResponse>(`/patients/${patientId}/routines/${id}`, data);
  return res.data.routine;
}

export async function removeRoutine(patientId: string, id: string): Promise<void> {
  await api.delete(`/patients/${patientId}/routines/${id}`);
}

export async function completeRoutine(patientId: string, routineId: string): Promise<void> {
  await api.post(`/patients/${patientId}/routines/${routineId}/completions`);
}

// Reminders
export async function listReminders(patientId: string, routineId: string): Promise<Reminder[]> {
  const res = await api.get<ReminderListResponse>(`/patients/${patientId}/routines/${routineId}/reminders`);
  return res.data.reminders;
}

export async function createReminder(patientId: string, routineId: string, data: {
  title: string;
  message?: string;
  remindAt: string;
  recurrence?: Reminder["recurrence"];
  isVoiceEnabled?: boolean;
}): Promise<Reminder> {
  const res = await api.post<ReminderSingleResponse>(`/patients/${patientId}/routines/${routineId}/reminders`, data);
  return res.data.reminder;
}

export async function updateReminder(patientId: string, routineId: string, id: string, data: Partial<{
  title: string;
  message: string;
  remindAt: string;
  isActive: boolean;
  isVoiceEnabled: boolean;
}>): Promise<Reminder> {
  const res = await api.patch<ReminderSingleResponse>(`/patients/${patientId}/routines/${routineId}/reminders/${id}`, data);
  return res.data.reminder;
}

export async function removeReminder(patientId: string, routineId: string, id: string): Promise<void> {
  await api.delete(`/patients/${patientId}/routines/${routineId}/reminders/${id}`);
}
