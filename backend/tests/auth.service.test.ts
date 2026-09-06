import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), create: vi.fn() },
}));
vi.mock("../src/config/prisma.js", () => ({ default: prismaMock }));

import { login, register } from "../src/services/auth.service.js";

const baseUser = {
  id: "patient-1", email: "patient@example.com", fullName: "Patient One", role: "PATIENT" as const,
  language: "EN", status: "ACTIVE" as const, passwordHash: "",
};

describe("authentication service", () => {
  beforeEach(() => vi.clearAllMocks());

  it("registers a patient and never returns a password hash", async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockImplementation(async ({ data }: { data: typeof baseUser }) => ({ ...baseUser, passwordHash: data.passwordHash }));
    const result = await register({ email: " PATIENT@example.com ", password: "long-password-123", fullName: "Patient One", role: "PATIENT" });
    expect(prismaMock.user.create).toHaveBeenCalledOnce();
    expect(prismaMock.user.create.mock.calls[0][0].data.passwordHash).not.toBe("long-password-123");
    expect(result.user).not.toHaveProperty("passwordHash");
    expect(result.user.email).toBe("patient@example.com");
    expect(result.accessToken).toBeTypeOf("string");
  });

  it("rejects duplicate registration without revealing an existing account", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: "existing" });
    await expect(register({ email: "patient@example.com", password: "long-password-123", fullName: "Patient", role: "PATIENT" }))
      .rejects.toMatchObject({ statusCode: 409, message: "Unable to register with these details" });
  });

  it("logs in with valid credentials and returns only safe user fields", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...baseUser, passwordHash: await bcrypt.hash("long-password-123", 12) });
    const result = await login("PATIENT@example.com", "long-password-123");
    expect(result.accessToken).toBeTypeOf("string");
    expect(result.user).not.toHaveProperty("passwordHash");
  });

  it("rejects invalid credentials with a generic response", async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    await expect(login("missing@example.com", "wrong-password")).rejects.toMatchObject({ statusCode: 401, message: "Invalid email or password" });
  });
});
