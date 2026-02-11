"use client";

import { useEffect, useRef, useMemo, useState, useCallback } from "react";
import { useTradeStore } from "@/hooks/useTradeStore";
import { TokenIcon } from "@/components/TokenIcon";
import { formatAmount, formatTimeAgo, getExplorerUrl, formatPriceUsd } from "@/lib/utils";
import { computeUsdPrice } from "@trade-monitor/shared";
import type { UnifiedTrade } from "@trade-monitor/shared";
import { CHAIN_COLORS } from "@/lib/constants";

const TYPE_COLORS: Record<string, string> = {
  buy: "bg-primary/20 text-primary",
  sell: "bg-sell/20 text-sell",
  swap: "bg-swap/20 text-swap",
};

/**
 * Compute the USD price per unit of the non-base token in a trade.
 * Thin wrapper around the shared computeUsdPrice function.
 */
function getSwapPriceUsd(
  trade: UnifiedTrade,
  nativePrices: Record<string, number>,
): number | null {
  const outcome = computeUsdPrice(trade, nativePrices);
  return outcome.status === "ok" ? outcome.data.priceUsd : null;
}

interface TradeTableProps {
  tokenAddress?: string;
}

function exportTradesToCsv(trades: UnifiedTrade[], nativePrices: Record<string, number>) {
  const headers = ["Time", "Chain", "DEX", "Type", "Token In", "Amount In", "Token Out", "Amount Out", "Price USD", "Tx Hash"];
  const rows = trades.map((t) => {
    const price = getSwapPriceUsd(t, nativePrices);
    return [
      new Date(t.timestamp).toISOString(),
      t.chain,
      t.dex,
      t.type,
      t.tokenIn.symbol ?? t.tokenIn.address,
      formatAmount(t.tokenIn.amount, t.tokenIn.decimals),
      t.tokenOut.symbol ?? t.tokenOut.address,
      formatAmount(t.tokenOut.amount, t.tokenOut.decimals),
      price !== null ? price.toString() : "",
      t.txHash,
    ];
  });
  const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `trades-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function TradeTable({ tokenAddress }: TradeTableProps) {
  const allTrades = useTradeStore((s) => s.trades);
  const selectedChain = useTradeStore((s) => s.selectedChain);
  const nativePrices = useTradeStore((s) => s.nativePrices);

  // Accumulated trades map keyed by trade.id — prevents rows from disappearing
  // when the global 500-trade buffer evicts older entries for this token.
  const accumulatedRef = useRef<Map<string, UnifiedTrade>>(new Map());
  const [prevTokenAddress, setPrevTokenAddress] = useState(tokenAddress);

  // Reset accumulated trades when token changes
  if (tokenAddress !== prevTokenAddress) {
    accumulatedRef.current = new Map();
    setPrevTokenAddress(tokenAddress);
  }

  const trades = useMemo(() => {
    let filtered = selectedChain
      ? allTrades.filter((t) => t.chain === selectedChain)
      : allTrades;
    if (tokenAddress) {
      filtered = filtered.filter(
        (t) =>
          t.tokenIn.address === tokenAddress ||
          t.tokenOut.address === tokenAddress,
      );
    }

    if (!tokenAddress) return filtered;

    // Merge new matching trades into the accumulated set
    const acc = accumulatedRef.current;
    for (const trade of filtered) {
      if (!acc.has(trade.id)) {
        acc.set(trade.id, trade);
      }
    }

    // Cap accumulated trades at 500 to prevent unbounded memory growth
    const MAX_ACCUMULATED = 500;
    if (acc.size > MAX_ACCUMULATED) {
      const sorted = Array.from(acc.entries()).sort(
        (a, b) => b[1].timestamp - a[1].timestamp,
      );
      acc.clear();
      for (let k = 0; k < MAX_ACCUMULATED; k++) {
        acc.set(sorted[k][0], sorted[k][1]);
      }
    }

    // Return accumulated trades sorted newest-first
    return Array.from(acc.values()).sort((a, b) => b.timestamp - a.timestamp);
  }, [allTrades, selectedChain, tokenAddress]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const prevTradeCount = useRef(trades.length);

  const handleExport = useCallback(() => {
    if (trades.length > 0) exportTradesToCsv(trades, nativePrices);
  }, [trades, nativePrices]);

  useEffect(() => {
    // Only auto-scroll when new trades are added (count increases)
    if (scrollRef.current && trades.length > prevTradeCount.current) {
      scrollRef.current.scrollTop = 0;
    }
    prevTradeCount.current = trades.length;
  }, [trades.length]);

  return (
    <div className="h-full flex flex-col">
      {trades.length > 0 && (
        <div className="flex items-center justify-end px-4 py-1.5 border-b border-border shrink-0">
          <button
            onClick={handleExport}
            className="px-2.5 py-1 text-xs rounded border border-border text-text-secondary hover:text-text hover:border-text-secondary transition-colors"
          >
            Export CSV
          </button>
        </div>
      )}
      <div
        ref={scrollRef}
        className="flex-1 overflow-auto trade-table-container"
      >
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-surface border-b border-border">
          <tr className="text-text-secondary text-xs uppercase tracking-wider">
            <th className="px-4 py-3 text-left font-medium">Time</th>
            <th className="px-4 py-3 text-left font-medium">Chain</th>
            <th className="px-4 py-3 text-left font-medium">DEX</th>
            <th className="px-4 py-3 text-left font-medium">Type</th>
            <th className="px-4 py-3 text-left font-medium">Token In</th>
            <th className="px-4 py-3 text-right font-medium">Amount In</th>
            <th className="px-4 py-3 text-left font-medium">Token Out</th>
            <th className="px-4 py-3 text-right font-medium">Amount Out</th>
            <th className="px-4 py-3 text-right font-medium">Price USD</th>
            <th className="px-4 py-3 text-left font-medium">Tx</th>
          </tr>
        </thead>

        <tbody className="divide-y divide-border">
          {trades.length === 0 ? (
            <tr>
              <td
                colSpan={10}
                className="px-4 py-12 text-center text-text-secondary"
              >
                No trades yet. Waiting for real-time data...
              </td>
            </tr>
          ) : (
            trades.map((trade) => (
              <tr
                key={trade.id}
                className="hover:bg-surface/50 transition-colors"
              >
                <td className="px-4 py-2 text-text-secondary whitespace-nowrap">
                  {formatTimeAgo(trade.timestamp)}
                </td>

                <td className="px-4 py-2">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                      CHAIN_COLORS[trade.chain] ?? "bg-gray-500/20 text-gray-400"
                    }`}
                  >
                    {trade.chain}
                  </span>
                </td>

                <td className="px-4 py-2 text-text-secondary whitespace-nowrap">
                  {trade.dex}
                </td>

                <td className="px-4 py-2">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-xs font-semibold uppercase ${
                      TYPE_COLORS[trade.type] ?? ""
                    }`}
                  >
                    {trade.type}
                  </span>
                </td>

                <td className="px-4 py-2">
                  <TokenIcon
                    address={trade.tokenIn.address}
                    symbol={trade.tokenIn.symbol}
                  />
                </td>

                <td className="px-4 py-2 text-right font-mono text-text">
                  {formatAmount(trade.tokenIn.amount, trade.tokenIn.decimals)}
                </td>

                <td className="px-4 py-2">
                  <TokenIcon
                    address={trade.tokenOut.address}
                    symbol={trade.tokenOut.symbol}
                  />
                </td>

                <td className="px-4 py-2 text-right font-mono text-text">
                  {formatAmount(trade.tokenOut.amount, trade.tokenOut.decimals)}
                </td>

                <td className="px-4 py-2 text-right font-mono text-text">
                  {(() => {
                    const price = getSwapPriceUsd(trade, nativePrices);
                    return price !== null ? formatPriceUsd(price) : "—";
                  })()}
                </td>

                <td className="px-4 py-2">
                  <a
                    href={getExplorerUrl(trade.chain, trade.txHash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary hover:underline font-mono text-xs"
                  >
                    {trade.txHash.slice(0, 8)}...
                  </a>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}
