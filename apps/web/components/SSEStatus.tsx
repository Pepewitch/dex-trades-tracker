/**
 * SSE connection status indicator component.
 *
 * Displays a small colored dot with text showing the current state of the
 * Server-Sent Events connection to the backend:
 *
 * - Green dot + "Connected" — EventSource is open, receiving events
 * - Yellow dot + "Connecting..." — Initial connection or reconnecting
 * - Red dot + "Disconnected" — Connection lost or manually disconnected
 * - Red dot + "Error" — Connection error (will auto-reconnect)
 *
 * This gives users immediate visual feedback about the real-time data stream.
 */
"use client";

import type { SSEConnectionStatus } from "@/hooks/useSSE";

/**
 * Props for the SSEStatus component.
 */
interface SSEStatusProps {
  /** Current connection status from the useSSE hook */
  status: SSEConnectionStatus;
}

/** Map of connection status to display configuration */
const STATUS_CONFIG: Record<
  SSEConnectionStatus,
  { dotColor: string; label: string }
> = {
  connected: {
    dotColor: "bg-primary", // Green dot
    label: "Connected",
  },
  connecting: {
    dotColor: "bg-yellow-400", // Yellow dot
    label: "Connecting...",
  },
  disconnected: {
    dotColor: "bg-sell", // Red dot
    label: "Disconnected",
  },
  error: {
    dotColor: "bg-sell", // Red dot
    label: "Error",
  },
};

/**
 * SSEStatus component — small indicator showing real-time connection health.
 *
 * @param props - Contains the current SSE connection status
 */
export function SSEStatus({ status }: SSEStatusProps) {
  const config = STATUS_CONFIG[status];

  return (
    <div className="flex items-center gap-2 text-sm">
      {/* Animated dot — pulses when connecting */}
      <span
        className={`
          inline-block w-2 h-2 rounded-full
          ${config.dotColor}
          ${status === "connecting" ? "animate-pulse" : ""}
        `}
      />
      <span className="text-text-secondary">{config.label}</span>
    </div>
  );
}
