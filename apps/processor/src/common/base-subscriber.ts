/**
 * Abstract base class for chain-specific subscribers.
 *
 * Each chain (Base, Solana, etc.) implements its own subscriber that extends
 * this class. The subscriber is responsible for:
 * 1. Connecting to the chain's RPC endpoint (WebSocket)
 * 2. Subscribing to relevant on-chain events (swap logs)
 * 3. Decoding those events into UnifiedTrade objects
 * 4. Emitting the trades via the onTrade callback
 *
 * The publisher (see publisher.ts) registers itself as the trade handler
 * and is responsible for distributing trades to Redis and Postgres.
 */

import type { UnifiedTrade } from "../types";

/**
 * Callback type for trade event handlers.
 * Invoked each time a new swap event is decoded and ready to be published.
 */
export type TradeHandler = (trade: UnifiedTrade) => void;

/**
 * Abstract base class that all chain subscribers must extend.
 *
 * Provides a simple event-emitter pattern: the orchestrator registers
 * a callback via onTrade(), and the subscriber calls emit() whenever
 * a new trade is decoded from on-chain data.
 */
export abstract class BaseChainSubscriber {
  /** The registered trade callback, or null if none has been set yet */
  protected onTradeCallback: TradeHandler | null = null;

  /**
   * Connect to the chain's RPC endpoint and start listening for swap events.
   * Implementations should set up WebSocket subscriptions here.
   */
  abstract connect(): Promise<void>;

  /**
   * Gracefully disconnect from the RPC endpoint.
   * Implementations should clean up WebSocket connections and subscriptions.
   */
  abstract disconnect(): Promise<void>;

  /**
   * Register a callback to be invoked whenever a new trade is decoded.
   * Only one callback can be active at a time (last one wins).
   *
   * @param callback - Function to call with each decoded UnifiedTrade
   */
  onTrade(callback: TradeHandler): void {
    this.onTradeCallback = callback;
  }

  /**
   * Emit a decoded trade to the registered callback.
   * Safe to call even if no callback has been registered (it's a no-op).
   *
   * @param trade - The decoded UnifiedTrade to emit
   */
  protected emit(trade: UnifiedTrade): void {
    this.onTradeCallback?.(trade);
  }
}
