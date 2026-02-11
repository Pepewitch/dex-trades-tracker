/**
 * EventSource (SSE) hook with automatic reconnection and exponential backoff.
 *
 * Connects to the backend SSE endpoint and dispatches incoming trade and candle
 * events to the provided callback handlers. The hook manages the full lifecycle:
 *
 * 1. On mount: Creates an EventSource connection to the given URL
 * 2. On open: Sets status to "connected", optionally fetches recent trades
 *    from a REST endpoint to hydrate the initial state
 * 3. On "trade" event: Parses JSON and calls onTrade callback
 * 4. On "candle" event: Parses JSON and calls onCandle callback
 * 5. On error: Sets status to "error", tears down the connection, and
 *    schedules a reconnection attempt with exponential backoff
 * 6. On unmount: Cleanly closes the EventSource connection
 *
 * The reconnection strategy uses exponential backoff starting at 1 second,
 * doubling each attempt, up to a maximum of 30 seconds between retries.
 */
"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import type { UnifiedTrade, OHLCVCandle } from "@trade-monitor/shared";

/**
 * Possible states of the SSE connection.
 * - "connecting": Initial state or reconnection in progress
 * - "connected": EventSource is open and receiving events
 * - "disconnected": Manually disconnected or unmounted
 * - "error": Connection failed, will attempt reconnection
 */
export type SSEConnectionStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

/**
 * Options for the useSSE hook.
 */
export interface UseSSEOptions {
  /** URL of the SSE endpoint (e.g., "http://localhost:3001/sse") */
  url: string;
  /** Callback fired when a new trade event arrives */
  onTrade?: (trade: UnifiedTrade) => void;
  /** Callback fired when a candle update event arrives */
  onCandle?: (candle: OHLCVCandle) => void;
  /** Callback fired with initial trades from REST hydration */
  onHydrate?: (trades: UnifiedTrade[]) => void;
}

/**
 * Return value of the useSSE hook.
 */
export interface UseSSEReturn {
  /** Current connection status */
  status: SSEConnectionStatus;
  /** Manually disconnect and stop reconnecting */
  disconnect: () => void;
}

/** Initial reconnection delay in milliseconds */
const INITIAL_BACKOFF_MS = 1_000;
/** Maximum reconnection delay in milliseconds */
const MAX_BACKOFF_MS = 30_000;

/**
 * React hook that manages an EventSource (SSE) connection with automatic
 * reconnection using exponential backoff.
 *
 * @param options - SSE connection options (URL, event handlers)
 * @returns Object with current connection status and disconnect function
 *
 * @example
 * const { status } = useSSE({
 *   url: "http://localhost:3001/sse",
 *   onTrade: (trade) => addTrade(trade),
 *   onCandle: (candle) => updateCandle(candle),
 * });
 */
export function useSSE({
  url,
  onTrade,
  onCandle,
  onHydrate,
}: UseSSEOptions): UseSSEReturn {
  const [status, setStatus] = useState<SSEConnectionStatus>("connecting");

  // Use refs for callbacks so we don't re-create the EventSource when they change
  const onTradeRef = useRef(onTrade);
  const onCandleRef = useRef(onCandle);
  const onHydrateRef = useRef(onHydrate);
  onTradeRef.current = onTrade;
  onCandleRef.current = onCandle;
  onHydrateRef.current = onHydrate;

  // Refs for managing reconnection state
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const backoffRef = useRef(INITIAL_BACKOFF_MS);
  const isDisconnectedRef = useRef(false);

  /**
   * Create and configure a new EventSource connection.
   * Sets up event listeners for open, trade, candle, and error events.
   */
  const connect = useCallback(() => {
    // Don't reconnect if manually disconnected
    if (isDisconnectedRef.current) return;

    setStatus("connecting");

    const es = new EventSource(url);
    eventSourceRef.current = es;

    // Connection opened successfully
    es.onopen = () => {
      setStatus("connected");
      // Reset backoff on successful connection
      backoffRef.current = INITIAL_BACKOFF_MS;

      // Hydrate initial state by fetching recent trades from the REST endpoint
      if (onHydrateRef.current) {
        const apiBase = url.replace(/\/sse$/, "");
        fetch(`${apiBase}/api/trades?limit=200`)
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
          })
          .then((trades) => {
            onHydrateRef.current?.(trades);
          })
          .catch((err) => {
            console.warn("[useSSE] Hydration fetch failed:", err.message);
          });
      }
    };

    // Listen for named "trade" events from the server
    es.addEventListener("trade", (event) => {
      try {
        const trade = JSON.parse(event.data) as UnifiedTrade;
        onTradeRef.current?.(trade);
      } catch (err) {
        console.error("[useSSE] Failed to parse trade event:", err);
      }
    });

    // Listen for named "candle" events from the server
    es.addEventListener("candle", (event) => {
      try {
        const candle = JSON.parse(event.data) as OHLCVCandle;
        onCandleRef.current?.(candle);
      } catch (err) {
        console.error("[useSSE] Failed to parse candle event:", err);
      }
    });

    // Handle connection errors — close and schedule reconnection
    es.onerror = () => {
      setStatus("error");
      es.close();
      eventSourceRef.current = null;

      // Schedule reconnection with exponential backoff
      if (!isDisconnectedRef.current) {
        const delay = backoffRef.current;
        backoffRef.current = Math.min(delay * 2, MAX_BACKOFF_MS);

        reconnectTimeoutRef.current = setTimeout(() => {
          connect();
        }, delay);
      }
    };
  }, [url]);

  /**
   * Manually disconnect from the SSE stream and stop reconnection attempts.
   */
  const disconnect = useCallback(() => {
    isDisconnectedRef.current = true;
    setStatus("disconnected");

    // Clear any pending reconnection timeout
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    // Close the EventSource if it exists
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  // Setup: connect on mount, disconnect on unmount
  useEffect(() => {
    isDisconnectedRef.current = false;
    connect();

    // Cleanup on unmount
    return () => {
      disconnect();
    };
  }, [connect, disconnect]);

  return { status, disconnect };
}
