/**
 * Solana chain log subscriber.
 *
 * Connects to a Solana RPC node via WebSocket and subscribes to logs from
 * all supported DEX programs. When a log event is received, it fetches the
 * full parsed transaction and delegates to the decoder for swap extraction.
 *
 * Subscription strategy:
 * - Uses `connection.onLogs(programId, callback, 'confirmed')` for each
 *   DEX program ID in ALL_DEX_PROGRAM_IDS
 * - Each callback receives the transaction signature and logs
 * - Fetches the full transaction with `getParsedTransaction` to get
 *   balance information needed for the balance-diff approach
 *
 * Note: We subscribe to all DEX programs individually rather than using
 * a single "all" subscription to reduce noise (Solana has enormous tx volume).
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { BaseChainSubscriber } from "../common/base-subscriber";
import { decodeSolanaSwap, type ParsedTransaction } from "./decoder";
import { ALL_DEX_PROGRAM_IDS, getSolanaConfig } from "../types";

// ----- Types -----

/**
 * Type for the log callback from @solana/web3.js onLogs subscription.
 */
interface LogsCallbackInfo {
  /** The transaction signature */
  signature: string;
  /** Error info (null if successful) */
  err: any;
  /** Log messages from the transaction */
  logs: string[];
}

// ----- Subscriber implementation -----

/**
 * Solana chain subscriber that watches for DEX swap events via log subscriptions.
 *
 * Usage:
 *   const subscriber = new SolanaSubscriber();
 *   subscriber.onTrade((trade) => console.log(trade));
 *   await subscriber.connect();
 */
export class SolanaSubscriber extends BaseChainSubscriber {
  /** @solana/web3.js Connection instance (handles WebSocket internally) */
  private connection: Connection | null = null;

  /** Array of subscription IDs (for cleanup on disconnect) */
  private subscriptionIds: number[] = [];

  /** Set of transaction signatures currently being processed (dedup) */
  private processingSignatures = new Set<string>();

  /** Custom RPC URL override (useful for testing) */
  private rpcUrl?: string;

  /** Custom WebSocket URL override (useful for testing) */
  private wsUrl?: string;

  /**
   * @param rpcUrl - Optional HTTP RPC URL override
   * @param wsUrl - Optional WebSocket URL override
   */
  constructor(rpcUrl?: string, wsUrl?: string) {
    super();
    this.rpcUrl = rpcUrl;
    this.wsUrl = wsUrl;
  }

  /**
   * Connect to the Solana RPC and start subscribing to DEX program logs.
   *
   * Creates subscriptions for each DEX program ID so we receive events
   * from all supported DEXes (Jupiter, Raydium, Orca, Meteora, PumpFun).
   */
  async connect(): Promise<void> {
    const config = getSolanaConfig();
    const rpcUrl = this.rpcUrl ?? config.rpcUrl;
    const wsUrl = this.wsUrl ?? config.wsUrl;

    // Create the connection with both HTTP and WebSocket endpoints
    this.connection = new Connection(rpcUrl, {
      wsEndpoint: wsUrl,
      commitment: "confirmed",
    });

    // Subscribe to logs for each DEX program
    for (const programId of ALL_DEX_PROGRAM_IDS) {
      try {
        const subId = this.connection.onLogs(
          new PublicKey(programId),
          async (logInfo: LogsCallbackInfo) => {
            await this.handleLogEvent(logInfo);
          },
          "confirmed",
        );

        this.subscriptionIds.push(subId);
      } catch (error) {
        console.error(
          `[solana-subscriber] Failed to subscribe to program ${programId}:`,
          error,
        );
      }
    }

    console.log(
      `[solana-subscriber] Connected with ${this.subscriptionIds.length} program subscriptions`,
    );
  }

  /**
   * Disconnect from the Solana RPC and remove all subscriptions.
   */
  async disconnect(): Promise<void> {
    if (!this.connection) return;

    // Remove all log subscriptions
    for (const subId of this.subscriptionIds) {
      try {
        await this.connection.removeOnLogsListener(subId);
      } catch (error) {
        // Ignore errors during cleanup
      }
    }

    this.subscriptionIds = [];
    this.processingSignatures.clear();
    this.connection = null;

    console.log("[solana-subscriber] Disconnected");
  }

  /**
   * Handle a log event from the subscription.
   *
   * On receiving a log event:
   * 1. Skip if the transaction failed (err is not null)
   * 2. Skip if we're already processing this signature (dedup)
   * 3. Fetch the full parsed transaction
   * 4. Pass to the decoder to extract the swap
   * 5. Emit the resulting trade
   *
   * @param logInfo - The log callback info from onLogs
   */
  private async handleLogEvent(logInfo: LogsCallbackInfo): Promise<void> {
    // Skip failed transactions
    if (logInfo.err) return;

    const { signature } = logInfo;

    // Dedup: skip if already processing this signature
    // (A single transaction can trigger multiple program log events)
    if (this.processingSignatures.has(signature)) return;
    this.processingSignatures.add(signature);

    // Clean up old signatures to prevent memory leak
    // (Keep at most 10k signatures in the dedup set)
    if (this.processingSignatures.size > 10_000) {
      const toDelete = [...this.processingSignatures].slice(0, 5_000);
      for (const sig of toDelete) {
        this.processingSignatures.delete(sig);
      }
    }

    try {
      if (!this.connection) return;

      // Fetch the full parsed transaction for balance information
      const tx = await this.connection.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
      });

      if (!tx) return;

      // Decode the swap from the transaction
      const trade = decodeSolanaSwap(tx as unknown as ParsedTransaction, signature);

      if (trade) {
        this.emit(trade);
      }
    } catch (error) {
      console.error(
        `[solana-subscriber] Failed to process tx ${signature}:`,
        error,
      );
    } finally {
      // Allow re-processing after a delay (in case the same sig comes again
      // after we've finished processing it)
      setTimeout(() => {
        this.processingSignatures.delete(signature);
      }, 30_000);
    }
  }
}
