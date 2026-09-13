import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
describe("application foundation", () => {
  const app = createApp();
  it("returns welcome info on root GET /", async () => {
    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.name).toBe("MemorySaathi API Server");
  });
  it("returns a non-sensitive health response", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { status: "ok" } });
  });
  it("returns the standard 404 response", async () => {
    const response = await request(app).get("/missing");
    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
  });

  it("rejects a protected route without authentication", async () => {
    const response = await request(app).get("/auth/me");
    expect(response.status).toBe(401);
  });
});
