"use client";

import { useCallback } from "react";
import type { UnifiedTrade, OHLCVCandle } from "@trade-monitor/shared";
import { useSSE } from "@/hooks/useSSE";
import { useTradeStore } from "@/hooks/useTradeStore";
import { TokenPairsTable } from "@/components/TokenPairsTable";
import { TokenDetailPanel } from "@/components/TokenDetailPanel";
import { ChainSelector } from "@/components/ChainSelector";
import { SSEStatus } from "@/components/SSEStatus";

const SSE_URL = process.env.NEXT_PUBLIC_SSE_URL ?? "http://localhost:3001/sse";

export default function DashboardPage() {
  const addTrade = useTradeStore((s) => s.addTrade);
  const addTrades = useTradeStore((s) => s.addTrades);
  const updateCandle = useTradeStore((s) => s.updateCandle);
  const selectedToken = useTradeStore((s) => s.selectedToken);

  const handleTrade = useCallback(
    (trade: UnifiedTrade) => {
      addTrade(trade);
    },
    [addTrade],
  );

  const handleCandle = useCallback(
    (candle: OHLCVCandle) => {
      updateCandle(candle);
    },
    [updateCandle],
  );

  const { status } = useSSE({
    url: SSE_URL,
    onTrade: handleTrade,
    onCandle: handleCandle,
    onHydrate: addTrades,
  });

  return (
    <div className="flex flex-col h-screen">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-3 border-b border-border bg-surface shrink-0">
        <h1 className="text-xl font-bold tracking-tight">
          <span className="text-primary">DEX</span> Trade Monitor
        </h1>
        <div className="flex items-center gap-4">
          <SSEStatus status={status} />
          <ChainSelector />
        </div>
      </header>

      {/* Main content: pairs table + detail panel */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* Token pairs table — fills available width */}
        <section className="flex-1 overflow-hidden">
          <TokenPairsTable />
        </section>

        {/* Detail panel — slides in from right */}
        <TokenDetailPanel />
      </div>
    </div>
  );
}
