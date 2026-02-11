/**
 * Timestamp conversion helpers.
 *
 * The system mixes millisecond and second timestamps in different contexts:
 * - UnifiedTrade.timestamp is in milliseconds
 * - OHLCVCandle.time is in seconds (required by lightweight-charts)
 * - Solana blockTime is in seconds
 * - EVM block timestamps are in seconds
 *
 * These helpers provide safe conversion with basic sanity checks.
 */

/**
 * Convert a millisecond timestamp to seconds.
 * Validates that the input looks like milliseconds (> 1e12).
 *
 * @param ts - Unix timestamp in milliseconds
 * @returns Unix timestamp in seconds (floored)
 */
export function msToSec(ts: number): number {
  if (ts > 1e12) {
    return Math.floor(ts / 1000);
  }
  // Already looks like seconds — return as-is with a warning in debug
  if (process.env.DEBUG) {
    console.debug(`[timestamps] msToSec called with value that looks like seconds: ${ts}`);
  }
  return Math.floor(ts);
}

/**
 * Convert a second timestamp to milliseconds.
 * Validates that the input looks like seconds (< 1e12).
 *
 * @param ts - Unix timestamp in seconds
 * @returns Unix timestamp in milliseconds
 */
export function secToMs(ts: number): number {
  if (ts < 1e12) {
    return ts * 1000;
  }
  // Already looks like milliseconds — return as-is with a warning in debug
  if (process.env.DEBUG) {
    console.debug(`[timestamps] secToMs called with value that looks like milliseconds: ${ts}`);
  }
  return ts;
}
