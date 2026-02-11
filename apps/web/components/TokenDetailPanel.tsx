"use client";

import { useEffect, useState } from "react";
import { useTradeStore, type TokenPairData } from "@/hooks/useTradeStore";
import { formatAddress } from "@/lib/utils";
import { TradeChart } from "@/components/TradeChart";
import { TradeTable } from "@/components/TradeTable";
import { CHAIN_COLORS } from "@/lib/constants";
import type { OHLCVCandle, CandleInterval } from "@trade-monitor/shared";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

const TIMEFRAMES: CandleInterval[] = ["1m", "5m", "15m", "1h", "4h", "1d"];

export function TokenDetailPanel() {
  const selectedToken = useTradeStore((s) => s.selectedToken);
  const setSelectedToken = useTradeStore((s) => s.setSelectedToken);
  const tokenPairs = useTradeStore((s) => s.tokenPairs);
  const loadHistoricalCandles = useTradeStore((s) => s.loadHistoricalCandles);
  const historicalCandles = useTradeStore((s) => s.historicalCandles);

  const [timeframe, setTimeframe] = useState<CandleInterval>("1m");
  const [isLoadingCandles, setIsLoadingCandles] = useState(false);

  // Fetch historical candles when a token is selected or timeframe changes
  useEffect(() => {
    if (!selectedToken) return;
    const hKey = `${selectedToken}:${timeframe}`;
    // Skip if we already have historical data for this pair:interval
    if (historicalCandles[hKey]) return;

    setIsLoadingCandles(true);
    fetch(`${API_BASE}/api/candles/${selectedToken}/${timeframe}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<OHLCVCandle[]>;
      })
      .then((candles) => {
        loadHistoricalCandles(selectedToken, timeframe, candles);
      })
      .catch((err) => {
        console.warn("Failed to load historical candles:", err.message);
      })
      .finally(() => {
        setIsLoadingCandles(false);
      });
  }, [selectedToken, timeframe]);

  const isOpen = selectedToken !== null;
  const pair: TokenPairData | undefined = selectedToken
    ? tokenPairs[selectedToken]
    : undefined;

  return (
    <>
      {/* Backdrop — closes panel on click */}
      {isOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/30 lg:hidden"
          onClick={() => setSelectedToken(null)}
        />
      )}

      {/* Slide-in panel */}
      <div
        className={`detail-panel border-l border-border bg-surface flex flex-col z-30 ${
          isOpen ? "detail-panel-open" : ""
        }`}
      >
        {pair && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-text text-lg truncate">
                      {pair.symbol ?? "Unknown"}
                    </span>
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-xs font-medium shrink-0 ${
                        CHAIN_COLORS[pair.chain] ?? "bg-gray-500/20 text-gray-400"
                      }`}
                    >
                      {pair.chain}
                    </span>
                  </div>
                  <span className="text-text-secondary text-xs font-mono">
                    {formatAddress(pair.address)}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setSelectedToken(null)}
                className="shrink-0 w-8 h-8 flex items-center justify-center rounded hover:bg-border/50 text-text-secondary hover:text-text transition-colors"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M4 4L12 12M12 4L4 12"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            {/* Timeframe selector */}
            <div className="flex items-center gap-1 px-4 py-2 border-b border-border shrink-0">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${
                    timeframe === tf
                      ? "bg-primary/20 text-primary"
                      : "text-text-secondary hover:text-text hover:bg-border/50"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            {/* Chart section (~45%) */}
            <section className="h-[45%] border-b border-border shrink-0">
              <TradeChart pair={selectedToken!} interval={timeframe} isLoading={isLoadingCandles} />
            </section>

            {/* Trades section (~55%) */}
            <section className="flex-1 overflow-hidden">
              <TradeTable tokenAddress={selectedToken!} />
            </section>
          </>
        )}
      </div>
    </>
  );
}
