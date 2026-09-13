/**
 * Server-Sent Events (SSE) controller for real-time notifications
 * 
 * Provides a streaming endpoint that caregivers/doctors can subscribe to.
 * Events are pushed when patients complete sessions, alerts fire, etc.
 */

import { Router, Response } from "express";
import { authenticate, AuthRequest } from "../middleware/auth.js";

// In-memory SSE client registry (keyed by userId)
const clients = new Map<string, Set<Response>>();

export function addClient(userId: string, res: Response): void {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId)!.add(res);
}

export function removeClient(userId: string, res: Response): void {
  const set = clients.get(userId);
  if (set) {
    set.delete(res);
    if (set.size === 0) clients.delete(userId);
  }
}

/**
 * Broadcast an event to a specific user
 */
export function sendEventToUser(userId: string, event: string, data: unknown): void {
  const set = clients.get(userId);
  if (!set) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try { res.write(payload); } catch { /* client disconnected */ }
  }
}

/**
 * Broadcast an event to all connected caregivers/doctors of a patient
 * (We broadcast to all connected users for simplicity — frontend filters)
 */
export function broadcastEvent(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [, set] of clients) {
    for (const res of set) {
      try { res.write(payload); } catch { /* ignore */ }
    }
  }
}

export const eventsRouter = Router();

/**
 * GET /events/stream — SSE endpoint
 * Client connects and receives real-time events
 */
eventsRouter.get("/stream", authenticate, (req: AuthRequest, res) => {
  const userId = req.user!.id;

  // SSE headers
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // Nginx compatibility
  });

  // Send initial connection event
  res.write(`event: connected\ndata: ${JSON.stringify({ userId, ts: Date.now() })}\n\n`);

  // Register client
  addClient(userId, res);

  // Heartbeat every 30 seconds to keep connection alive
  const heartbeat = setInterval(() => {
    try { res.write(`: heartbeat\n\n`); } catch { clearInterval(heartbeat); }
  }, 30_000);

  // Cleanup on disconnect
  req.on("close", () => {
    clearInterval(heartbeat);
    removeClient(userId, res);
  });
});
