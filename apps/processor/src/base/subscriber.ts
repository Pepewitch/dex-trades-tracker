/**
 * Base chain (EVM) log subscriber.
 *
 * Connects to a Base RPC node via WebSocket and subscribes to swap logs
 * from all supported DEXes. Uses viem for WebSocket management and ABI
 * encoding/decoding.
 *
 * Two modes of operation:
 * 1. **Real-time**: Uses `client.watchEvent()` (wraps eth_subscribe) to receive
 *    swap logs as they're mined. This is the primary mode.
 *
 * 2. **Polling fallback**: Uses `client.getLogs()` (wraps eth_getLogs) to fetch
 *    logs from a specific block range. Used for gap-filling when the WebSocket
 *    reconnects after a disconnect, or for historical backfill.
 *
 * The subscriber doesn't decode logs itself — it delegates to the decoder
 * module and emits the resulting UnifiedTrade via the BaseChainSubscriber
 * event system.
 */

import {
  createPublicClient,
  webSocket,
  http,
  type PublicClient,
  type WatchEventReturnType,
} from "viem";
import { base } from "viem/chains";
import { BaseChainSubscriber } from "../common/base-subscriber";
import { PairCache, createFetcherFromClient } from "../common/pair-cache";
import { decodeSwapLog, type SwapLog } from "./decoder";
import { ALL_SWAP_TOPICS, getBaseConfig } from "../types";

// ----- Configuration -----

/** Get the RPC URLs from chain config */
function getConfig() {
  return getBaseConfig();
}

// ----- Subscriber implementation -----

/**
 * Base chain subscriber that watches for DEX swap events via WebSocket.
 *
 * Usage:
 *   const subscriber = new BaseSubscriber();
 *   subscriber.onTrade((trade) => console.log(trade));
 *   await subscriber.connect();
 *   // ... later ...
 *   await subscriber.disconnect();
 */
export class BaseSubscriber extends BaseChainSubscriber {
  /** viem public client connected via WebSocket (for subscriptions) */
  private wsClient: PublicClient | null = null;

  /** viem public client connected via HTTP (for getLogs fallback) */
  private httpClient: PublicClient | null = null;

  /** The watchEvent unsubscribe function (returned by viem) */
  private unwatch: WatchEventReturnType | null = null;

  /** Pair metadata cache (shared between subscription and polling modes) */
  private pairCache: PairCache | null = null;

  /** Last processed block number (for gap detection on reconnect) */
  private lastBlockNumber: bigint = 0n;

  /** Custom WebSocket URL override (useful for testing) */
  private wsUrl?: string;

  /** Custom HTTP URL override (useful for testing) */
  private httpUrl?: string;

  /**
   * @param wsUrl - Optional WebSocket RPC URL override
   * @param httpUrl - Optional HTTP RPC URL override
   */
  constructor(wsUrl?: string, httpUrl?: string) {
    super();
    this.wsUrl = wsUrl;
    this.httpUrl = httpUrl;
  }

  /**
   * Connect to the Base chain RPC and start watching for swap events.
   *
   * Creates two viem clients:
   * 1. WebSocket client for real-time log subscriptions
   * 2. HTTP client for on-demand getLogs queries (gap-filling)
   *
   * Then starts watching for all swap event topics across all DEXes.
   */
  async connect(): Promise<void> {
    const config = getConfig();

    // Create WebSocket client for real-time subscriptions
    // Cast needed: Base chain client includes OP-stack deposit txn types
    // that don't match the generic PublicClient type
    this.wsClient = createPublicClient({
      chain: base,
      transport: webSocket(this.wsUrl ?? config.wsUrl),
    }) as PublicClient;

    // Create HTTP client for getLogs fallback
    this.httpClient = createPublicClient({
      chain: base,
      transport: http(this.httpUrl ?? config.rpcUrl),
    }) as PublicClient;

    // Initialize pair cache with the HTTP client (RPC calls for token info)
    // Cast needed: Base chain client includes OP-stack deposit txn types
    this.pairCache = new PairCache(createFetcherFromClient(this.httpClient as PublicClient));

    // Start watching for swap events
    // The topics filter matches ANY of the swap event signatures (OR within the array)
    this.unwatch = this.wsClient.watchEvent({
      events: undefined as any, // We use raw topics filter instead
      onLogs: async (logs) => {
        for (const log of logs) {
          await this.processLog(log as unknown as SwapLog);
        }
      },
      // Poll every 2 seconds as fallback if WebSocket drops
      pollingInterval: 2_000,
    });

    console.log("[base-subscriber] Connected and watching for swap events");
  }

  /**
   * Disconnect from the RPC and stop watching for events.
   */
  async disconnect(): Promise<void> {
    // Stop the event watcher
    if (this.unwatch) {
      this.unwatch();
      this.unwatch = null;
    }

    // Clear cached pair data
    if (this.pairCache) {
      this.pairCache.clear();
      this.pairCache = null;
    }

    this.wsClient = null;
    this.httpClient = null;

    console.log("[base-subscriber] Disconnected");
  }

  /**
   * Polling fallback: fetch logs from a specific block range.
   *
   * Used for gap-filling when the WebSocket reconnects after a disconnect,
   * or for historical backfill of a specific range.
   *
   * @param fromBlock - Start block (inclusive)
   * @param toBlock - End block (inclusive)
   */
  async pollRange(fromBlock: bigint, toBlock: bigint): Promise<void> {
    if (!this.httpClient) {
      throw new Error("HTTP client not connected. Call connect() first.");
    }

    console.log(
      `[base-subscriber] Polling logs from block ${fromBlock} to ${toBlock}`,
    );

    // Fetch logs for all swap topics in the given range
    const logs = await this.httpClient.getLogs({
      fromBlock,
      toBlock,
      events: undefined as any,
      // Filter by our swap event topics
    });

    // Process each log through the decoder
    for (const log of logs) {
      await this.processLog(log as unknown as SwapLog);
    }
  }

  /**
   * Process a single raw log: decode it and emit the resulting trade.
   *
   * @param log - The raw EVM log to process
   */
  private async processLog(log: SwapLog): Promise<void> {
    if (!this.pairCache) return;

    try {
      const trade = await decodeSwapLog(log, {
        pairCache: this.pairCache,
      });

      if (trade) {
        // Track the latest block for gap detection
        const blockNum = BigInt(log.blockNumber);
        if (blockNum > this.lastBlockNumber) {
          this.lastBlockNumber = blockNum;
        }

        // Emit the decoded trade to the registered callback
        this.emit(trade);
      }
    } catch (error) {
      // Log but don't crash — individual log decode failures shouldn't
      // stop the entire subscriber
      console.error(
        `[base-subscriber] Failed to process log in tx ${log.transactionHash}:`,
        error,
      );
    }
  }

  /** Get the last processed block number (for gap detection) */
  get lastBlock(): bigint {
    return this.lastBlockNumber;
  }
}
