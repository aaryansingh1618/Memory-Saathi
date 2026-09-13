/**
 * React hook for Server-Sent Events (SSE) — Real-time notifications
 * 
 * Connects to the backend SSE stream and provides incoming events
 * to the component tree. Automatically reconnects on disconnection.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { getToken } from "../api/client";

export interface SSEEvent {
  type: string;
  data: Record<string, unknown>;
  receivedAt: number;
}

interface UseEventStreamOptions {
  enabled?: boolean;
  onEvent?: (event: SSEEvent) => void;
}

export function useEventStream({ enabled = true, onEvent }: UseEventStreamOptions = {}) {
  const [events, setEvents] = useState<SSEEvent[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [latestEvent, setLatestEvent] = useState<SSEEvent | null>(null);
  const sourceRef = useRef<EventSource | null>(null);
  const reconnectTimer = useRef<number | null>(null);

  const connect = useCallback(() => {
    const token = getToken();
    if (!token || !enabled) return;

    // EventSource doesn't support custom headers, so we pass token as query param
    const baseUrl = import.meta.env.VITE_API_URL || "http://localhost:3000";
    const url = `${baseUrl}/events/stream?token=${encodeURIComponent(token)}`;

    try {
      const es = new EventSource(url);

      es.addEventListener("connected", (e) => {
        setIsConnected(true);
        console.log("[SSE] Connected:", JSON.parse(e.data));
      });

      es.addEventListener("session_completed", (e) => {
        const sseEvent: SSEEvent = {
          type: "session_completed",
          data: JSON.parse(e.data),
          receivedAt: Date.now(),
        };
        setEvents(prev => [sseEvent, ...prev].slice(0, 50)); // Keep last 50
        setLatestEvent(sseEvent);
        onEvent?.(sseEvent);
      });

      es.addEventListener("cognitive_alert", (e) => {
        const sseEvent: SSEEvent = {
          type: "cognitive_alert",
          data: JSON.parse(e.data),
          receivedAt: Date.now(),
        };
        setEvents(prev => [sseEvent, ...prev].slice(0, 50));
        setLatestEvent(sseEvent);
        onEvent?.(sseEvent);
      });

      es.addEventListener("low_score_alert", (e) => {
        const sseEvent: SSEEvent = {
          type: "low_score_alert",
          data: JSON.parse(e.data),
          receivedAt: Date.now(),
        };
        setEvents(prev => [sseEvent, ...prev].slice(0, 50));
        setLatestEvent(sseEvent);
        onEvent?.(sseEvent);
      });

      es.onerror = () => {
        setIsConnected(false);
        es.close();
        // Auto-reconnect after 5 seconds
        reconnectTimer.current = window.setTimeout(connect, 5000);
      };

      sourceRef.current = es;
    } catch {
      // SSE not supported or failed
      setIsConnected(false);
    }
  }, [enabled, onEvent]);

  useEffect(() => {
    connect();
    return () => {
      sourceRef.current?.close();
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
    };
  }, [connect]);

  const clearEvents = useCallback(() => {
    setEvents([]);
    setLatestEvent(null);
  }, []);

  return { events, latestEvent, isConnected, clearEvents };
}
