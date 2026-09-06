import { api, setToken, clearToken } from "./client";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: "PATIENT" | "CAREGIVER" | "DOCTOR" | "ADMIN";
  language: string;
}

interface AuthResponse {
  success: boolean;
  data: { user: AuthUser; accessToken: string };
}

interface MeResponse {
  success: boolean;
  data: { user: { id: string; email: string; role: AuthUser["role"] } };
}

export async function login(email: string, password: string): Promise<AuthUser> {
  const res = await api.post<AuthResponse>("/auth/login", { email, password });
  setToken(res.data.accessToken);
  return res.data.user;
}

export async function register(input: {
  email: string;
  password: string;
  fullName: string;
  role: "PATIENT" | "CAREGIVER";
  phone?: string;
  language?: string;
}): Promise<AuthUser> {
  const res = await api.post<AuthResponse>("/auth/register", input);
  setToken(res.data.accessToken);
  return res.data.user;
}

export async function me(): Promise<AuthUser | null> {
  try {
    const res = await api.get<MeResponse>("/auth/me");
    return res.data.user as AuthUser;
  } catch {
    clearToken();
    return null;
  }
}

export async function logout(): Promise<void> {
  try {
    await api.post("/auth/logout");
  } finally {
    clearToken();
  }
}
