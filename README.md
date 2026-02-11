# DEX Trade Monitor

Real-time DEX trade monitoring system that captures buy/sell/swap events from **Solana** and **Base** chains, persists them to PostgreSQL, and streams them to a web dashboard via Server-Sent Events (SSE).

## Architecture

```
                    Solana RPC                    Base RPC
                        |                            |
                        v                            v
              +-------------------+      +-------------------+
              | Solana Processor  |      |  Base Processor   |
              | (logsSubscribe +  |      | (eth_subscribe    |
              |  balance-diff     |      |  3 swap topics)   |
              |  parser)          |      |  V2/V3/Balancer   |
              +--------+----------+      +--------+----------+
                       |                          |
                       v                          v
              +-------------------------------------------+
              |              Redis Pub/Sub                 |
              |  channels: trades:solana, trades:base      |
              |  sorted sets: recent:solana, recent:base   |
              +--------------------+----------------------+
                                   |
                                   v
              +-------------------------------------------+
              |          Hono SSE Backend Server           |
              |  - Subscribes to Redis channels            |
              |  - Builds OHLCV candles in memory          |
              |  - Broadcasts via SSE to all clients       |
              |  - REST: /api/trades, /api/candles         |
              +--------------------+----------------------+
                                   |
                                   v
              +-------------------------------------------+
              |       Next.js Frontend Dashboard           |
              |  - EventSource with auto-reconnection      |
              |  - TradingView Lightweight Charts           |
              |  - Real-time scrolling trade table          |
              |  - Chain selector (Solana / Base / All)     |
              +-------------------------------------------+
```

## Monorepo Structure

```
ai-week-2/
├── apps/
│   ├── web/          # Next.js 15 + Tailwind v4 + lightweight-charts
│   ├── server/       # Bun + Hono SSE backend
│   └── processor/    # Bun chain processors (1 instance per chain)
├── packages/
│   ├── shared/       # Types, constants, stablecoin configs
│   └── db/           # Drizzle ORM schema + migrations
├── docker-compose.yml
├── turbo.json
└── package.json
```

### What Each Part Does

| Component | Role | Runtime |
|-----------|------|---------|
| `apps/processor` | Subscribes to RPC nodes, parses swap events, publishes to Redis + Postgres | Bun |
| `apps/server` | Subscribes to Redis, broadcasts via SSE, serves REST API | Bun + Hono |
| `apps/web` | Dashboard with real-time trade table and candlestick chart | Next.js 15 |
| `packages/shared` | `UnifiedTrade` type, EVM topic hashes, Solana program IDs, stablecoin lists | TypeScript |
| `packages/db` | Drizzle schema for `trades` and `candles` tables, migration runner | Drizzle ORM |

## Quick Start

### Prerequisites

- [Bun](https://bun.sh) >= 1.2
- [Docker](https://www.docker.com/) (for Redis + PostgreSQL)

### Setup

```bash
# 1. Start infrastructure
docker-compose up -d

# 2. Install dependencies
bun install

# 3. Run database migrations
bun run db:migrate

# 4. Start everything (in separate terminals)
bun run dev:server           # SSE backend on :3001
bun run dev:web              # Next.js frontend on :3000
bun run dev:processor:base   # Base chain processor
bun run dev:processor:solana # Solana chain processor
```

### Test with Mock Data (No RPC Needed)

```bash
# Start the server and frontend, then run the mock publisher:
bun run mock

# This publishes fake trades to Redis every 200ms.
# Open http://localhost:3000 to see the dashboard update in real-time.
```

## Running Tests

```bash
# Run all tests across the monorepo
bun test

# Run tests for a specific app
bun test apps/processor/
bun test apps/server/
bun test apps/web/
bun test packages/shared/
```

Current test count: **147 tests, 448 assertions** across 13 test files.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `BASE_RPC_URL` | QuickNode endpoint | Base chain HTTP RPC |
| `BASE_WS_URL` | Derived from RPC URL | Base chain WebSocket RPC |
| `SOLANA_RPC_URL` | QuickNode endpoint | Solana HTTP RPC |
| `SOLANA_WS_URL` | Derived from RPC URL | Solana WebSocket RPC |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection URL |
| `DATABASE_URL` | `postgres://dev:dev@localhost:5432/trade_monitor` | PostgreSQL connection URL |
| `PORT` | `3001` | Backend server port |

## Supported DEXes

### Base (EVM)

Only **3 event topic hashes** are needed to cover all supported DEXes:

| DEX | Type | Topic | How It's Detected |
|-----|------|-------|-------------------|
| Uniswap V2 | V2 fork | `0xd78ad95f...` | Factory: `0x8909Dc15...` |
| SushiSwap | V2 fork | `0xd78ad95f...` | Factory: `0x71524B4f...` |
| PancakeSwap V2 | V2 fork | `0xd78ad95f...` | Factory: `0x02a84c1b...` |
| Aerodrome AMM | V2 fork | `0xd78ad95f...` | Factory: `0x420DD381...` |
| Uniswap V3 | V3 fork | `0xc42079f9...` | Factory: `0x33128a8f...` |
| PancakeSwap V3 | V3 fork | `0xc42079f9...` | Factory: `0x0BFbCF9f...` |
| Aerodrome SlipStream | V3 fork | `0xc42079f9...` | Factory: `0xeC8E5342...` |
| Balancer V2 | Custom | `0x2170c741...` | Vault: `0xBA122222...` |

### Solana

| DEX | Program ID | How It's Detected |
|-----|-----------|-------------------|
| Jupiter V6 | `JUP6LkbZ...` | Outer instruction program ID |
| Raydium AMM V4 | `675kPX9M...` | Program ID in instructions |
| Raydium CLMM | `CAMMCzo5...` | Program ID in instructions |
| Raydium CPMM | `CPMMoo8L...` | Program ID in instructions |
| Orca Whirlpool | `whirLbMi...` | Program ID in instructions |
| Meteora DLMM | `LBUZKhRx...` | Program ID in instructions |
| Meteora Dynamic | `Eo7WjKq6...` | Program ID in instructions |
| PumpFun | `6EF8rrec...` | Program ID in instructions |
| PumpSwap | `pAMMBay6...` | Program ID in instructions |

**Swap amounts** are extracted using the `preTokenBalances`/`postTokenBalances` diff approach — this works universally for all DEXes without needing per-program instruction parsing.

**Jupiter double-counting prevention:** When Jupiter is the outer instruction, inner DEX program calls are attributed to Jupiter only (not counted separately).

## Trade Classification

Each trade is classified based on the tokens involved:

- **buy** = spending native token (ETH/SOL) or stablecoin to get another token
- **sell** = spending a token to get native token or stablecoin
- **swap** = token-to-token (neither side is native or stablecoin)

Stablecoin and native token lists are configured per chain in `packages/shared/src/constants/stablecoins.ts`.

## How to Add a New DEX

### EVM — V2/V3 Fork (Config Only, No Code Changes)

Most EVM DEXes are Uniswap V2 or V3 forks and emit identical `Swap` events.

1. Find the DEX's **factory contract address** on the target chain
2. Add it to `packages/shared/src/constants/evm.ts` in the `BASE_FACTORIES` map:
   ```typescript
   export const BASE_FACTORIES: FactoryConfig = {
     // ... existing entries
     "0xYourNewFactoryAddress": "your_dex_name",
   };
   ```
3. Done. The existing subscription and decoder handle it automatically because the event signatures are identical.

### EVM — Non-Standard Events (New Decoder)

For DEXes with unique swap event signatures (not a V2/V3 fork):

1. Compute the `keccak256` hash of the event signature
2. Add it to `SWAP_TOPICS` in `packages/shared/src/constants/evm.ts`
3. Add it to `ALL_SWAP_TOPICS` array
4. Add a new decoder branch in `apps/processor/src/base/decoder.ts`
5. Add test fixtures in `apps/processor/fixtures/`

### Solana — New Program

1. Add the program ID to `DEX_PROGRAMS` in `packages/shared/src/constants/solana.ts`
2. Add it to `PROGRAM_TO_DEX` mapping in the same file
3. The balance-diff parser handles amount extraction automatically — no per-program parsing needed
4. Add test fixtures in `apps/processor/fixtures/`

### New Chain

1. Create a new directory: `apps/processor/src/<chain>/`
2. Implement `subscriber.ts` (extends `BaseChainSubscriber`) and `decoder.ts`
3. Add chain config in `packages/shared/src/config/chains.ts`
4. Add stablecoin/native token lists in `packages/shared/src/constants/stablecoins.ts`
5. Add Redis channel subscription in `apps/server/src/redis.ts`

## Key Technical Decisions

| Decision | Choice | Why |
|----------|--------|-----|
| Runtime | Bun | High performance, native Redis support, fast test runner |
| Real-time transport | SSE (not Socket.io) | Unidirectional data, built-in browser reconnection, simpler |
| EVM parsing | 3 topic hashes + `eth_subscribe` | Catches ALL V2/V3/Balancer forks in one subscription |
| Solana parsing | `preTokenBalances`/`postTokenBalances` diff | Universal — works for every DEX, no per-program amount parsing |
| Chart library | lightweight-charts (Apache 2.0) | Free, performant, official TradingView library |
| State management | Zustand | Lightweight, no boilerplate, good for streaming data |
| ORM | Drizzle | Type-safe, SQL-level control, native Bun support |
| Monorepo | Turborepo + Bun workspaces | Fast installs + task caching |

## Data Flow

1. **Processor** subscribes to chain RPC → receives raw events
2. **Processor** decodes events into `UnifiedTrade` format
3. **Processor** publishes to Redis Pub/Sub channel `trades:{chain}` + writes to sorted set `recent:{chain}` + batch-inserts to PostgreSQL
4. **Server** subscribes to Redis channels → receives trades
5. **Server** builds OHLCV candles in memory from incoming trades
6. **Server** broadcasts `event: trade` and `event: candle` to all SSE clients
7. **Frontend** receives SSE events → updates Zustand store → re-renders table + chart
