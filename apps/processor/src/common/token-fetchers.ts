/**
 * Chain-specific RPC fetchers for token metadata (symbol, name, decimals).
 *
 * Each factory function returns a TokenMetadataFetcher that the
 * TokenMetadataCache calls on Tier 3 cache misses. The fetchers use
 * Promise.allSettled so that a failing name() call doesn't block symbol().
 */

import type { PublicClient } from "viem";
import type { Connection } from "@solana/web3.js";
import { PublicKey } from "@solana/web3.js";

// ----- Types -----

/** The metadata shape returned by all fetchers */
export interface TokenMetadataResult {
  symbol: string | null;
  name: string | null;
  decimals: number | null;
}

/** Generic fetcher signature — takes a token address, returns metadata */
export type TokenMetadataFetcher = (address: string) => Promise<TokenMetadataResult>;

// ----- EVM fetcher -----

/** Minimal ABI for reading symbol() from an ERC-20 token contract */
const symbolAbi = [
  {
    inputs: [],
    name: "symbol",
    outputs: [{ name: "", type: "string" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** Minimal ABI for reading name() from an ERC-20 token contract */
const nameAbi = [
  {
    inputs: [],
    name: "name",
    outputs: [{ name: "", type: "string" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** Minimal ABI for reading decimals() from an ERC-20 token contract */
const decimalsAbi = [
  {
    inputs: [],
    name: "decimals",
    outputs: [{ name: "", type: "uint8" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/**
 * Create a token metadata fetcher for EVM chains using a viem PublicClient.
 *
 * Calls symbol(), name(), and decimals() on the ERC-20 contract.
 * Uses Promise.allSettled so a failing name() doesn't block symbol().
 */
export function createEvmTokenFetcher(client: PublicClient): TokenMetadataFetcher {
  return async (tokenAddress: string): Promise<TokenMetadataResult> => {
    const address = tokenAddress as `0x${string}`;

    const [symbolResult, nameResult, decimalsResult] = await Promise.allSettled([
      client.readContract({ address, abi: symbolAbi, functionName: "symbol" }),
      client.readContract({ address, abi: nameAbi, functionName: "name" }),
      client.readContract({ address, abi: decimalsAbi, functionName: "decimals" }),
    ]);

    return {
      symbol: symbolResult.status === "fulfilled" ? (symbolResult.value as string) : null,
      name: nameResult.status === "fulfilled" ? (nameResult.value as string) : null,
      decimals: decimalsResult.status === "fulfilled" ? Number(decimalsResult.value) : null,
    };
  };
}

// ----- Solana fetcher -----

/** Metaplex Token Metadata program ID */
const METAPLEX_METADATA_PROGRAM = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
);

/**
 * Derive the Metaplex metadata PDA for a given mint address.
 */
function deriveMetadataPda(mint: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("metadata"),
      METAPLEX_METADATA_PROGRAM.toBuffer(),
      mint.toBuffer(),
    ],
    METAPLEX_METADATA_PROGRAM,
  );
  return pda;
}

/**
 * Parse symbol and name from Borsh-encoded Metaplex metadata account data.
 *
 * The Metaplex metadata layout (v1) has:
 *   - 1 byte: key
 *   - 32 bytes: update authority
 *   - 32 bytes: mint
 *   - 4 bytes: name length (u32 LE) + name bytes
 *   - 4 bytes: symbol length (u32 LE) + symbol bytes
 *   - 4 bytes: uri length (u32 LE) + uri bytes
 *   ...
 *
 * Offset starts at 1 + 32 + 32 = 65 for name.
 */
function parseMetaplexMetadata(data: Buffer): { name: string | null; symbol: string | null } {
  try {
    let offset = 1 + 32 + 32; // key + updateAuthority + mint

    // Read name
    const nameLen = data.readUInt32LE(offset);
    offset += 4;
    const name = data.subarray(offset, offset + nameLen).toString("utf-8").replace(/\0/g, "").trim();
    offset += nameLen;

    // Read symbol
    const symbolLen = data.readUInt32LE(offset);
    offset += 4;
    const symbol = data.subarray(offset, offset + symbolLen).toString("utf-8").replace(/\0/g, "").trim();

    return {
      name: name || null,
      symbol: symbol || null,
    };
  } catch {
    return { name: null, symbol: null };
  }
}

/**
 * Create a token metadata fetcher for Solana using a @solana/web3.js Connection.
 *
 * Fetches metadata from the Metaplex metadata PDA (name + symbol) and
 * falls back to getParsedAccountInfo for decimals.
 */
export function createSolanaTokenFetcher(connection: Connection): TokenMetadataFetcher {
  return async (mintAddress: string): Promise<TokenMetadataResult> => {
    const mint = new PublicKey(mintAddress);
    const metadataPda = deriveMetadataPda(mint);

    const [metadataResult, accountResult] = await Promise.allSettled([
      connection.getAccountInfo(metadataPda),
      connection.getParsedAccountInfo(mint),
    ]);

    // Parse name + symbol from Metaplex metadata
    let symbol: string | null = null;
    let name: string | null = null;
    if (metadataResult.status === "fulfilled" && metadataResult.value?.data) {
      const parsed = parseMetaplexMetadata(metadataResult.value.data as Buffer);
      symbol = parsed.symbol;
      name = parsed.name;
    }

    // Parse decimals from the mint account
    let decimals: number | null = null;
    if (accountResult.status === "fulfilled" && accountResult.value?.value) {
      const data = accountResult.value.value.data;
      if (typeof data === "object" && "parsed" in data) {
        decimals = data.parsed?.info?.decimals ?? null;
      }
    }

    return { symbol, name, decimals };
  };
}
