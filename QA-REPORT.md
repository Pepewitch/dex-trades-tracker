# QA Report: Trade Monitor System

**Date:** 2026-02-11
**Scope:** Full system review — `apps/web`, `apps/server`, `apps/processor`, `packages/shared`, `packages/db`

---

## Table of Contents

1. [Performance Concerns](#1-performance-concerns)
2. [Code Quality Issues](#2-code-quality-issues)
3. [Missing Test Coverage](#3-missing-test-coverage)
4. [UX/UI Gaps](#4-uxui-gaps)
5. [Reliability & Data Integrity](#5-reliability--data-integrity)
6. [Security Concerns](#6-security-concerns)

---

## 1. Performance Concerns

### 1.1 Unbounded In-Memory Growth (Server — CandleBuilder)

**Location:** `apps/server/src/candle-builder.ts` — `currentCandles` Map

**Problem:** The `currentCandles` Map accumulates entries for every `pair + interval` combination and is never evicted. With hundreds of token pairs across 6 intervals, this grows linearly forever.

**Impact:** OOM crash on long-running server instances (days/weeks).

**Suggested Fixes:**
1. Add a max-size eviction policy (e.g., keep only 10,000 most-recently-updated candles; evict 20% when limit hit)
2. Implement TTL-based eviction — remove candles older than 24h that haven't been updated
3. Use an LRU cache library (`lru-cache`) instead of a plain Map

---

### 1.2 TradeTable Accumulated Trades Memory Leak (Frontend)

**Location:** `apps/web/components/TradeTable.tsx` — `accumulatedRef`

**Problem:** When viewing a token's detail panel, an `accumulatedRef` Map collects every matching trade and never evicts entries. In a high-volume token (1000+ trades/hour), this grows without bound.

**Impact:** Browser tab memory bloat, eventual tab crash on long sessions.

**Suggested Fixes:**
1. Cap the accumulated map at ~500 entries, evicting oldest when exceeded
2. Switch to a ring buffer with fixed size, matching the server's 500-trade limit
3. Add a "Load More" button instead of infinite accumulation

---

### 1.3 No Table Virtualization (Frontend)

**Location:** `apps/web/components/TokenPairsTable.tsx`, `TradeTable.tsx`

**Problem:** Both tables render all rows into the DOM. With 1000+ token pairs or 500 trades, this creates thousands of DOM nodes causing layout thrashing on every update.

**Impact:** Janky scrolling, high paint times, especially on lower-end devices.

**Suggested Fixes:**
1. Use `react-window` or `@tanstack/react-virtual` for virtual scrolling
2. Implement server-side pagination for the token pairs endpoint
3. At minimum, increase page size in `TokenPairsTable` and add lazy rendering for off-screen rows

---

### 1.4 O(n) Sort on Every Render (Frontend)

**Location:** `apps/web/components/TokenPairsTable.tsx:37`

**Problem:** `Object.entries(tokenPairs).sort(...)` runs on every render, even when data hasn't changed. With 1000+ pairs, this is unnecessarily expensive.

**Suggested Fixes:**
1. Move the sort into `useMemo` with a dependency on `tokenPairs` (it is in useMemo, but the sort could be a separate memoized step for clarity)
2. Maintain a pre-sorted array in the Zustand store instead of sorting on render
3. Use a stable sort key (insertion order) and only re-sort when the user requests it

---

### 1.5 Inefficient Redis Trade Merge (Server)

**Location:** `apps/server/src/redis.ts` — `getRecentTrades()`

**Problem:** Fetches `limit` trades from both chains independently, concatenates, then re-sorts and slices. Fetches up to 2x more data than needed.

**Suggested Fixes:**
1. Use a single Redis sorted set for all chains (keyed by timestamp) instead of per-chain sets
2. Fetch `limit` from each, merge with a two-pointer merge (O(n) instead of O(n log n) sort)
3. Add a `ZUNIONSTORE` + `ZRANGE` query to let Redis do the merge

---

### 1.6 Publisher Buffer Has No Backpressure (Processor)

**Location:** `apps/processor/src/common/publisher.ts`

**Problem:** Trades accumulate in an unbounded array buffer between 2-second flush intervals. During traffic spikes or DB slowdowns, the buffer can grow to millions of entries.

**Suggested Fixes:**
1. Add a high-water mark (e.g., 5000 trades) that triggers an immediate flush
2. Implement a bounded buffer that drops oldest trades when full
3. Add adaptive flush intervals — flush more frequently under load

---

### 1.7 Cache Thrashing Under High Volume (Processor)

**Location:** `apps/processor/src/common/pair-cache.ts`, `token-metadata-cache.ts`

**Problem:** Both caches use insertion-order eviction (delete first 10% when at 50k). This is not LRU — recently accessed but early-inserted entries get evicted, causing cache misses and unnecessary RPC calls.

**Suggested Fixes:**
1. Replace with proper LRU cache (e.g., `lru-cache` library or move entry to end on access)
2. Increase max size to 100k+ since token metadata is small (~200 bytes per entry)
3. Add cache hit/miss metrics to monitor effectiveness

---

## 2. Code Quality Issues

### 2.1 Duplicated Price Calculation Logic (3 Places)

**Locations:**
- `apps/server/src/candle-builder.ts` — `processTrade()`
- `apps/web/hooks/useTradeStore.ts` — `computePairUpdate()`
- `apps/web/components/TradeTable.tsx` — `getSwapPriceUsd()`

**Problem:** The same 6-way token classification (stablecoin/native/token) and USD price derivation logic is implemented independently in three files. If one is fixed or extended, the others must be updated manually.

**Suggested Fixes:**
1. Extract a shared `computeUsdPrice(trade, nativePrices)` function into `packages/shared/src/utils/pricing.ts` and import everywhere
2. At minimum, consolidate the frontend duplication — `TradeTable` should call the same function as `useTradeStore`
3. Add a comprehensive test suite for the shared pricing function covering all 6 cases

---

### 2.2 Duplicated Constants Across Files

**Locations:**
- `CHAIN_COLORS` defined identically in `TokenPairsTable.tsx:7` and `TradeTable.tsx:16`
- `WETH` address in both `packages/shared/src/constants/evm.ts` and `stablecoins.ts`
- `WSOL` address in both `packages/shared/src/constants/solana.ts` and `stablecoins.ts`
- `formatPrice` in `TokenPairsTable.tsx` vs `formatPriceUsd` in `TradeTable.tsx` (similar but different)

**Suggested Fixes:**
1. Create `apps/web/lib/constants.ts` for shared frontend constants (chain colors, format helpers)
2. Consolidate WETH/WSOL into single source of truth in `packages/shared` — import from one place
3. Unify price formatting into a single configurable function in `packages/shared`

---

### 2.3 Unsafe `any` Types (Frontend Chart)

**Location:** `apps/web/components/TradeChart.tsx:12-14`

```typescript
const chartRef = useRef<any>(null);
const candleSeriesRef = useRef<any>(null);
const volumeSeriesRef = useRef<any>(null);
```

**Problem:** Three `any`-typed refs lose all type safety for the lightweight-charts API. Method calls on these refs won't be type-checked.

**Suggested Fixes:**
1. Import proper types from `lightweight-charts` (`IChartApi`, `ISeriesApi<'Candlestick'>`, `ISeriesApi<'Histogram'>`)
2. Use `unknown` with type guards if the dynamic import makes direct typing difficult
3. Create a typed wrapper module around lightweight-charts

---

### 2.4 Silent Null Returns Hide Failures

**Locations:**
- `apps/server/src/candle-builder.ts` — `processTrade()` returns `null` on ~6 different failure conditions
- `apps/processor/src/base/decoder.ts` — all 3 decode functions catch errors and return `null`
- `apps/web/hooks/useTradeStore.ts` — `computePairUpdate()` returns `null` on multiple conditions

**Problem:** Callers cannot distinguish between "trade doesn't apply" (expected) and "computation failed" (bug). Makes debugging extremely difficult.

**Suggested Fixes:**
1. Return typed result objects: `{ status: 'skipped', reason: string } | { status: 'ok', data: T } | { status: 'error', error: Error }`
2. At minimum, add debug-level logging when returning null with the reason
3. Add metrics counters for each skip/error reason to monitor in production

---

### 2.5 Missing Input Validation (Server Routes)

**Locations:**
- `apps/server/src/routes/candles.ts` — `from`/`to` timestamp params not validated (can be negative, NaN, from > to)
- `apps/server/src/routes/trades.ts` — `limit` param accepts negative numbers
- `apps/server/src/candle-builder.ts` — no validation that `decimals` is in valid range (0-77)

**Suggested Fixes:**
1. Add Zod schemas for route parameter validation
2. Clamp `limit` with `Math.max(1, Math.min(value, 500))` and validate `from < to`
3. Add decimals range validation in the pricing computation

---

### 2.6 Ambiguous Function Naming

**Location:** `packages/shared/src/constants/stablecoins.ts`

**Problem:** `isBaseOrStable()` is confusing because "Base" is both a chain name and a general term. Reads as "is it the Base chain, or is it stable?" rather than "is it a base-layer token or stablecoin?"

**Suggested Fixes:**
1. Rename to `isReserveCurrency()` or `isQuoteToken()` — standard DeFi terminology
2. Add clear JSDoc explaining the semantics
3. Keep existing function as deprecated alias for backward compatibility

---

### 2.7 Hardcoded RPC API Keys in Source

**Location:** `packages/shared/src/config/chains.ts`

**Problem:** QuickNode API endpoint URLs (with embedded keys) are hardcoded as fallback defaults. These are committed to git.

**Suggested Fixes:**
1. Remove hardcoded URLs entirely — require env vars with clear error messages
2. If fallbacks are needed for local dev, use a `.env.example` file with placeholder values
3. Add a startup check that validates required env vars are set

---

## 3. Missing Test Coverage

### 3.1 Zero Tests for Candle Routes (Server — CRITICAL)

**Location:** `apps/server/src/routes/candles.ts` — **entire file untested**

**Problem:** The candles API endpoint handles time-range filtering, interval validation, database queries, and response formatting — all without a single test.

**Suggested Fixes:**
1. Add unit tests with a mock database for all interval types (1m, 5m, 15m, 1h, 4h, 1d)
2. Test edge cases: invalid interval, from > to, no DB connection (503), empty results
3. Add integration test with a real test database

---

### 3.2 No Tests for `flushToDb()` (Server)

**Location:** `apps/server/src/candle-builder.ts` — `flushToDb()` method

**Problem:** The database flush logic (SQL UPSERT with GREATEST/LEAST for OHLC) is completely untested. This is the only path that persists candle data.

**Suggested Fixes:**
1. Add unit test with mock DB verifying the SQL statement structure
2. Add integration test with real DB verifying OHLC values are correctly merged
3. Test the edge case where flush fails mid-batch

---

### 3.3 No Component Tests (Frontend — All Components)

**Problem:** Zero test files exist for any React component:
- `TokenPairsTable.tsx` — pagination, sorting, row click, empty state
- `TradeTable.tsx` — filtering, price display, trade accumulation, scrolling
- `TradeChart.tsx` — chart creation, candle updates, resize handling
- `TokenDetailPanel.tsx` — fetch logic, loading states, panel open/close
- `ChainSelector.tsx` — filter switching
- `SSEStatus.tsx` — connection status display
- `TokenIcon.tsx` — fallback rendering

**Suggested Fixes:**
1. Add tests using `@testing-library/react` for critical user flows (table rendering, clicking a token, seeing trades)
2. At minimum, test `TokenPairsTable` sorting/pagination and `TradeTable` filtering logic
3. Add snapshot tests for stable layout verification

---

### 3.4 Incomplete Hook Tests (Frontend)

**Location:** `apps/web/__tests__/useSSE.test.ts`, `useTradeStore.test.ts`

**Missing scenarios:**
- `useTradeStore`: No test for `nativePrices` computation, `sortedTokenPairs()` selector, or edge cases (NaN, Infinity, zero amounts)
- `useSSE`: No test for reconnection with exponential backoff, hydration fetch URL construction, or cleanup on unmount

**Suggested Fixes:**
1. Add parameterized tests for `computePairUpdate` with all 6 token classification cases
2. Test `nativePrices` update propagation through store
3. Add reconnection timer tests using fake timers

---

### 3.5 No Integration Tests for Full Pipeline (Processor)

**Problem:** No tests verify the end-to-end flow: `RPC event → Decoder → Enrichment → Publisher → Redis + Postgres`. Each component is tested in isolation, but integration failures (type mismatches, data transformation errors) go undetected.

**Suggested Fixes:**
1. Add `__tests__/integration/` with mocked external services (Redis, RPC, Postgres)
2. Test full Base pipeline: log → decode → enrich → publish
3. Test full Solana pipeline: signature → fetch → decode → enrich → publish

---

### 3.6 No Tests for Publisher Retry Logic (Processor)

**Location:** `apps/processor/src/common/publisher.ts` — `flushBuffer()` catch block

**Problem:** When DB insert fails, the batch is unshifted back into the buffer for retry. This retry logic (including ordering, deduplication, and max retry limits) is completely untested.

**Suggested Fixes:**
1. Add test with a mock DB that fails on first call, succeeds on second — verify retry works
2. Test that buffer ordering is maintained after retry
3. Add and test a max retry count to prevent infinite retries of poison-pill batches

---

### 3.7 Missing Edge Case Tests (Processor — Decoders)

**Missing test scenarios across `apps/processor/__tests__/`:**
- Base decoder: pair cache throws an error, extremely large amounts (overflow), malformed topics
- Solana decoder: empty `accountKeys`, missing `decimals` in token balance, `blockTime` is null
- Both: concurrent decode operations, trades with zero amounts on both sides

**Suggested Fixes:**
1. Add "adversarial" test fixtures with malformed/edge-case data
2. Add boundary value tests (amounts near `MAX_SAFE_INTEGER`, zero decimals, 77 decimals)
3. Add fuzz testing for decoder inputs

---

### 3.8 No Tests for Database Schema or Migrations

**Location:** `packages/db/`

**Problem:** No tests verify that the Drizzle ORM schema is correct, that migrations run successfully, or that constraints (NOT NULL, indexes) work as expected.

**Suggested Fixes:**
1. Add migration smoke test that runs migrations on an empty test database
2. Add schema tests verifying column constraints match expectations
3. Add a CI step that validates migrations are idempotent

---

## 4. UX/UI Gaps

### 4.1 No Timeframe Selection for Charts (CRITICAL for Trading UI)

**Location:** `apps/web/components/TradeChart.tsx`, `TokenDetailPanel.tsx`

**Problem:** The chart is hardcoded to 1-minute candles. Users cannot switch between timeframes (5m, 15m, 1h, 4h, 1d). This is the #1 expected feature in any price charting tool.

**Suggested Fixes:**
1. Add a timeframe selector bar (buttons: 1m, 5m, 15m, 1h, 4h, 1d) above the chart that updates the SSE subscription and historical candle fetch
2. Store selected timeframe in URL query params so it persists on refresh
3. Add keyboard shortcuts (1-6 keys) for quick timeframe switching

---

### 4.2 No Search/Filter in Token Pairs Table

**Location:** `apps/web/components/TokenPairsTable.tsx`

**Problem:** Users must scroll through the entire paginated table to find a specific token. No search box, no symbol filter.

**Suggested Fixes:**
1. Add a search input above the table that filters by symbol (case-insensitive substring match)
2. Add debounced search (300ms) to avoid filtering on every keystroke
3. Highlight matching text in results

---

### 4.3 No Column Sorting in Tables

**Location:** `apps/web/components/TokenPairsTable.tsx`, `TradeTable.tsx`

**Problem:** Token pairs table is hardcoded to sort by volume. Trade table is hardcoded to sort by time. Users cannot click column headers to sort by price, trade count, or other metrics.

**Suggested Fixes:**
1. Add sortable column headers with ascending/descending toggle (click header to cycle: unsorted → asc → desc)
2. Use `@tanstack/react-table` for full-featured table management
3. At minimum, let users sort token pairs by: volume, price, trade count, price change %

---

### 4.4 No Technical Indicators or Drawing Tools

**Location:** `apps/web/components/TradeChart.tsx`

**Problem:** The chart shows only candlesticks and a volume histogram. Professional trading UIs include: moving averages (SMA/EMA), RSI, MACD, Bollinger Bands, trendlines, horizontal lines, Fibonacci levels.

**Suggested Fixes:**
1. Add a simple overlay selector for SMA(20) and EMA(50) — these are computed client-side from candle data
2. Add a second panel below the chart for RSI or MACD (lightweight-charts supports multiple panes)
3. For drawing tools, consider `lightweight-charts` plugin system or switch to TradingView's charting library

---

### 4.5 No Loading States or Skeleton UI

**Locations:**
- `apps/web/components/TokenDetailPanel.tsx` — no spinner while fetching historical candles
- `apps/web/components/TradeChart.tsx` — shows "No candle data yet" without animation
- `apps/web/components/TokenPairsTable.tsx` — "Waiting for trade data..." text only

**Problem:** Users see static text during data loading. They can't tell if the system is working or frozen.

**Suggested Fixes:**
1. Add skeleton loaders (gray animated bars) for table rows and chart area
2. Add a spinner overlay on the chart while historical candles are loading
3. Add a pulsing dot next to "Waiting for trade data..." to indicate the connection is alive

---

### 4.6 Missing OHLC Display on Chart

**Location:** `apps/web/components/TradeChart.tsx`

**Problem:** No floating OHLC legend (Open, High, Low, Close, Volume) displayed on hover or at the top of the chart. Standard in all charting tools.

**Suggested Fixes:**
1. Use lightweight-charts' `subscribeCrosshairMove` to show OHLC values on hover
2. Display current candle OHLC as a legend bar above the chart
3. Show price change (absolute and %) from previous candle

---

### 4.7 No Export/Share Functionality

**Problem:** Users can't export trade data to CSV, share a chart view, or bookmark a specific token.

**Suggested Fixes:**
1. Add "Export CSV" button to the trade table (client-side generation with Blob URL)
2. Add URL-based state: `/?token=0x1234&chain=base&tf=1h` so views are shareable
3. Add "Copy Link" button for easy sharing

---

### 4.8 No Dark/Light Mode Toggle

**Location:** `apps/web/app/layout.tsx` — hardcoded `className="dark"`

**Problem:** Only dark mode is available. Some users prefer light mode, especially in well-lit environments.

**Suggested Fixes:**
1. Add a theme toggle button in the header
2. Use `next-themes` library for system-preference detection + manual override
3. Store preference in localStorage

---

### 4.9 Poor Mobile Responsiveness

**Location:** `apps/web/components/TokenDetailPanel.tsx`, `TokenPairsTable.tsx`

**Problem:** The detail panel takes 80vw on mobile, leaving no room for the table. Tables have many columns that don't fit on small screens.

**Suggested Fixes:**
1. On mobile, make the detail panel full-screen with a back button
2. Hide less-important table columns on small screens (DEX, Chain) and show them on hover/expand
3. Use responsive breakpoints: table view on desktop, card view on mobile

---

## 5. Reliability & Data Integrity

### 5.1 No Redis Reconnection Logic (Server)

**Location:** `apps/server/src/index.ts`

**Problem:** If the Redis subscription drops after initial connection, the server silently stops receiving new trades. The `/health` endpoint still returns "ok".

**Suggested Fixes:**
1. Implement subscription health monitoring — if no trades received for 30s, attempt resubscription
2. Add Redis connection state to the `/health` endpoint response
3. Implement exponential backoff reconnection with jitter

---

### 5.2 Data Loss on Process Crash (Server)

**Location:** `apps/server/src/candle-builder.ts`, `apps/server/src/index.ts`

**Problem:** In-memory candles are flushed to Postgres every 10 seconds. A crash loses up to 10 seconds of candle data. The shutdown handler doesn't await the final flush.

**Suggested Fixes:**
1. Add `await candleBuilder.flushToDb(db)` to the shutdown handler before `process.exit()`
2. Reduce flush interval to 2-3 seconds for less data loss
3. Add a write-ahead log (WAL) — write candle updates to Redis first, then flush to Postgres

---

### 5.3 No Dedup for Re-processed Trades (Processor)

**Location:** `apps/processor/src/common/publisher.ts`

**Problem:** If the Base subscriber's `pollRange()` is used for gap-filling after a reconnect, it may re-fetch trades already processed via WebSocket. These duplicates are published again to Redis and inserted again into Postgres (the DB has no unique constraint on trade content, only on `id`).

**Suggested Fixes:**
1. Add a unique constraint on `(chain, txHash, logIndex)` in the trades table and use `ON CONFLICT DO NOTHING`
2. Maintain a short-lived dedup set in the publisher (last 10k trade hashes)
3. Use the trade `id` (UUID) as idempotency key in Redis PUBLISH

---

### 5.4 SSE Client Memory Leak (Server)

**Location:** `apps/server/src/sse.ts`

**Problem:** If a client silently disconnects (network failure, no FIN packet), it remains in the `clients` Map. The broadcast loop will keep trying to write to dead streams until the write fails.

**Suggested Fixes:**
1. Add client heartbeat tracking — remove clients that haven't acknowledged heartbeats for 60s
2. Add a maximum client connection count and reject new connections when at capacity
3. Add periodic stale-client sweeps (every 30s, check for clients connected longer than 24h)

---

### 5.5 Publisher Retry Has No Max Attempts (Processor)

**Location:** `apps/processor/src/common/publisher.ts` — `flushBuffer()` catch block

**Problem:** When a DB batch insert fails, the batch is re-queued with `this.buffer.unshift(...batch)`. There's no retry counter, so a poison-pill batch (e.g., invalid data that always fails) will retry forever, blocking all subsequent batches.

**Suggested Fixes:**
1. Add a `retryCount` field to each batch; drop after 3-5 retries with error logging
2. Add exponential backoff between retries (don't hammer a struggling DB)
3. Move permanently-failed batches to a dead-letter queue (file or separate Redis list) for manual inspection

---

### 5.6 Inconsistent Timestamp Units

**Locations:**
- `packages/shared/src/types/trade.ts` — `timestamp: number` (milliseconds)
- `packages/db/src/schema/candles.ts` — `openTime: bigint` (seconds)
- `apps/server/src/candle-builder.ts` — converts between the two

**Problem:** No system-wide convention or validation for timestamp units. A mistake in any conversion produces silently wrong candle bucketing.

**Suggested Fixes:**
1. Add branded types: `type TimestampMs = number & { __brand: 'ms' }` and `type TimestampSec = number & { __brand: 'sec' }`
2. Add explicit conversion functions: `msToSec()`, `secToMs()` that validate ranges
3. Add runtime assertions in candle-builder: if timestamp < 1e10, it's probably seconds (wrong)

---

## 6. Security Concerns

### 6.1 Exposed RPC API Keys

**Location:** `packages/shared/src/config/chains.ts`

**Problem:** QuickNode RPC endpoint URLs with embedded API keys are hardcoded as fallback values in source code.

**Suggested Fix:** Remove fallbacks, require env vars, add `.env.example` for documentation.

---

### 6.2 No Rate Limiting on API Endpoints

**Location:** `apps/server/src/index.ts`

**Problem:** API endpoints (`/api/trades`, `/api/candles/*`, `/api/trades/stream`) have no rate limiting. A malicious client could exhaust server resources.

**Suggested Fixes:**
1. Add rate limiting middleware (e.g., `hono-rate-limiter` or custom sliding window)
2. Limit SSE connections per IP
3. Add request timeout middleware

---

### 6.3 Missing Database Indexes for Query Performance

**Location:** `packages/db/src/schema/trades.ts`

**Problem:** Missing indexes for common query patterns:
- No index on `(tokenInAddress, tokenOutAddress)` for pair lookups
- No index on `maker` for wallet-specific queries
- No index on `poolAddress` for pool-level aggregation

**Suggested Fix:** Add composite indexes matching the most common query patterns.

---

## Summary Matrix

| # | Area | Severity | Effort | Description |
|---|------|----------|--------|-------------|
| 1.1 | Perf | Critical | Medium | CandleBuilder unbounded Map growth |
| 1.2 | Perf | High | Low | TradeTable accumulated trades leak |
| 1.3 | Perf | Medium | Medium | No table virtualization |
| 1.6 | Perf | High | Low | Publisher buffer no backpressure |
| 2.1 | Quality | High | Medium | Price logic duplicated in 3 places |
| 2.5 | Quality | Medium | Low | Missing input validation on routes |
| 2.7 | Quality | High | Low | Hardcoded RPC API keys |
| 3.1 | Testing | Critical | Medium | Zero tests for candles route |
| 3.2 | Testing | Critical | Medium | flushToDb() untested |
| 3.3 | Testing | High | High | No component tests at all |
| 3.5 | Testing | High | Medium | No integration tests for pipeline |
| 4.1 | UX | Critical | Medium | No timeframe selection |
| 4.2 | UX | High | Low | No search in token table |
| 4.3 | UX | Medium | Medium | No column sorting |
| 4.5 | UX | Medium | Low | No loading states |
| 5.1 | Reliability | Critical | Medium | No Redis reconnection |
| 5.2 | Reliability | High | Low | Data loss on crash |
| 5.5 | Reliability | High | Low | Publisher retry has no max |
| 5.6 | Reliability | Medium | Low | Inconsistent timestamp units |
| 6.2 | Security | Medium | Low | No API rate limiting |

**Legend:** Severity — Critical (system failure risk), High (significant degradation), Medium (noticeable issue), Low (minor improvement)

---

*Generated by QA review on 2026-02-11. Items marked Critical should be addressed before production deployment.*
