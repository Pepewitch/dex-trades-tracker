import { create } from "zustand";
import type { UnifiedTrade, OHLCVCandle, CandleInterval } from "@trade-monitor/shared";
import { computeUsdPrice } from "@trade-monitor/shared";

const MAX_TRADES = 500;

export interface TokenPairData {
  address: string;
  symbol?: string;
  chain: string;
  latestPrice: number;
  volume: number;
  tradeCount: number;
  firstPrice: number;
  lastTradeTime: number;
}

export interface TradeStore {
  trades: UnifiedTrade[];
  candles: OHLCVCandle[];
  historicalCandles: Record<string, OHLCVCandle[]>;
  selectedChain: string | null;
  tokenPairs: Record<string, TokenPairData>;
  nativePrices: Record<string, number>;
  selectedToken: string | null;

  addTrade: (trade: UnifiedTrade) => void;
  addTrades: (trades: UnifiedTrade[]) => void;
  updateCandle: (candle: OHLCVCandle) => void;
  loadHistoricalCandles: (pair: string, interval: CandleInterval, candles: OHLCVCandle[]) => void;
  setSelectedChain: (chain: string | null) => void;
  setSelectedToken: (token: string | null) => void;
  filteredTrades: () => UnifiedTrade[];
  sortedTokenPairs: () => TokenPairData[];
}

function computePairUpdate(
  trade: UnifiedTrade,
  existing: Record<string, TokenPairData>,
  nativePrices: Record<string, number>,
): { pairs: Record<string, TokenPairData>; nativePrices: Record<string, number> } | null {
  const outcome = computeUsdPrice(trade, nativePrices);
  if (outcome.status !== "ok") return null;

  const { tokenAddress, priceUsd: price, volumeUsd: volume } = outcome.data;

  // Determine the symbol for the priced token
  const tokenSymbol =
    trade.tokenIn.address === tokenAddress
      ? trade.tokenIn.symbol
      : trade.tokenOut.address === tokenAddress
        ? trade.tokenOut.symbol
        : undefined;

  let updatedNativePrices = nativePrices;
  if (outcome.nativeUsdPrice !== undefined) {
    updatedNativePrices = { ...nativePrices, [trade.chain]: outcome.nativeUsdPrice };
  }

  const key = tokenAddress;
  const prev = existing[key];

  const updated: TokenPairData = prev
    ? {
        ...prev,
        symbol: tokenSymbol ?? prev.symbol,
        latestPrice: price,
        volume: prev.volume + volume,
        tradeCount: prev.tradeCount + 1,
        lastTradeTime: trade.timestamp,
      }
    : {
        address: tokenAddress,
        symbol: tokenSymbol,
        chain: trade.chain,
        latestPrice: price,
        volume,
        tradeCount: 1,
        firstPrice: price,
        lastTradeTime: trade.timestamp,
      };

  return { pairs: { ...existing, [key]: updated }, nativePrices: updatedNativePrices };
}

export const useTradeStore = create<TradeStore>((set, get) => ({
  trades: [],
  candles: [],
  historicalCandles: {},
  selectedChain: null,
  tokenPairs: {},
  nativePrices: {},
  selectedToken: null,

  addTrade: (trade) =>
    set((state) => {
      const result = computePairUpdate(trade, state.tokenPairs, state.nativePrices);
      return {
        trades: [trade, ...state.trades].slice(0, MAX_TRADES),
        ...(result ? { tokenPairs: result.pairs, nativePrices: result.nativePrices } : {}),
      };
    }),

  addTrades: (trades) =>
    set((state) => {
      let pairs = state.tokenPairs;
      let natives = state.nativePrices;
      // Process in chronological order (trades array is newest-first)
      for (let i = trades.length - 1; i >= 0; i--) {
        const result = computePairUpdate(trades[i], pairs, natives);
        if (result) {
          pairs = result.pairs;
          natives = result.nativePrices;
        }
      }
      return {
        trades: [...trades, ...state.trades].slice(0, MAX_TRADES),
        tokenPairs: pairs,
        nativePrices: natives,
      };
    }),

  updateCandle: (candle) =>
    set((state) => {
      const existingIndex = state.candles.findIndex(
        (c) => c.time === candle.time && c.pair === candle.pair,
      );

      let newCandles: OHLCVCandle[];
      if (existingIndex >= 0) {
        newCandles = [...state.candles];
        newCandles[existingIndex] = candle;
      } else {
        newCandles = [...state.candles, candle].sort((a, b) => a.time - b.time);
      }

      // Also upsert into historicalCandles keyed by pair:interval
      const hKey = `${candle.pair}:${candle.interval}`;
      const historical = state.historicalCandles[hKey];
      let newHistorical = state.historicalCandles;
      if (historical) {
        const hIdx = historical.findIndex(
          (c) => c.time === candle.time,
        );
        let updated: OHLCVCandle[];
        if (hIdx >= 0) {
          updated = [...historical];
          updated[hIdx] = candle;
        } else {
          updated = [...historical, candle].sort((a, b) => a.time - b.time);
        }
        newHistorical = { ...state.historicalCandles, [hKey]: updated };
      }

      return { candles: newCandles, historicalCandles: newHistorical };
    }),

  loadHistoricalCandles: (pair, interval, fetchedCandles) =>
    set((state) => ({
      historicalCandles: { ...state.historicalCandles, [`${pair}:${interval}`]: fetchedCandles },
    })),

  setSelectedChain: (chain) => set({ selectedChain: chain }),

  setSelectedToken: (token) => set({ selectedToken: token }),

  filteredTrades: () => {
    const { trades, selectedChain } = get();
    if (!selectedChain) return trades;
    return trades.filter((t) => t.chain === selectedChain);
  },

  sortedTokenPairs: () => {
    const { tokenPairs, selectedChain } = get();
    let pairs = Object.values(tokenPairs);
    if (selectedChain) {
      pairs = pairs.filter((p) => p.chain === selectedChain);
    }
    return pairs.sort((a, b) => b.volume - a.volume);
  },
}));
