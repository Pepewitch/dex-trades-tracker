"use client";

import { useMemo, useState, useCallback, useRef, useEffect } from "react";
import { useTradeStore, type TokenPairData } from "@/hooks/useTradeStore";
import { formatAddress, formatTimeAgo, formatPriceUsd, formatVolume } from "@/lib/utils";
import { CHAIN_COLORS } from "@/lib/constants";

const PAGE_SIZE = 30;

type SortField = "lastTradeTime" | "latestPrice" | "volume" | "tradeCount" | "change";
type SortDir = "asc" | "desc";

function getChange(pair: TokenPairData): number {
  return pair.firstPrice > 0
    ? ((pair.latestPrice - pair.firstPrice) / pair.firstPrice) * 100
    : 0;
}

export function TokenPairsTable() {
  const tokenPairs = useTradeStore((s) => s.tokenPairs);
  const selectedChain = useTradeStore((s) => s.selectedChain);
  const selectedToken = useTradeStore((s) => s.selectedToken);
  const setSelectedToken = useTradeStore((s) => s.setSelectedToken);
  const [page, setPage] = useState(0);

  // Search state with debounce
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSearchQuery(value.toLowerCase());
      setPage(0); // Reset pagination on search change
    }, 300);
  }, []);

  // Cleanup debounce timer
  useEffect(() => {
    return () => clearTimeout(debounceRef.current);
  }, []);

  // Sort state
  const [sortField, setSortField] = useState<SortField>("lastTradeTime");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const toggleSort = useCallback((field: SortField) => {
    setSortField((prev) => {
      if (prev === field) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        return prev;
      }
      setSortDir("desc");
      return field;
    });
  }, []);

  const allPairs = useMemo(() => {
    let list = Object.values(tokenPairs);
    if (selectedChain) list = list.filter((p) => p.chain === selectedChain);

    // Search filter
    if (searchQuery) {
      list = list.filter(
        (p) =>
          (p.symbol?.toLowerCase().includes(searchQuery)) ||
          p.address.toLowerCase().includes(searchQuery),
      );
    }

    // Sort
    const dir = sortDir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      switch (sortField) {
        case "latestPrice":
          return (a.latestPrice - b.latestPrice) * dir;
        case "volume":
          return (a.volume - b.volume) * dir;
        case "tradeCount":
          return (a.tradeCount - b.tradeCount) * dir;
        case "change":
          return (getChange(a) - getChange(b)) * dir;
        case "lastTradeTime":
        default:
          return (a.lastTradeTime - b.lastTradeTime) * dir;
      }
    });
  }, [tokenPairs, selectedChain, searchQuery, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(allPairs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pairs = allPairs.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const sortIndicator = (field: SortField) => {
    if (sortField !== field) return "";
    return sortDir === "asc" ? " \u25B2" : " \u25BC";
  };

  return (
    <div className="h-full flex flex-col">
      {/* Search bar */}
      <div className="px-4 py-2 border-b border-border shrink-0">
        <input
          type="text"
          value={searchInput}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search by symbol or address..."
          className="w-full px-3 py-1.5 text-sm bg-background border border-border rounded text-text placeholder:text-text-secondary focus:outline-none focus:border-primary"
        />
      </div>

      <div className="flex-1 overflow-auto trade-table-container">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-surface border-b border-border">
            <tr className="text-text-secondary text-xs uppercase tracking-wider">
              <th className="px-4 py-3 text-left font-medium w-10">#</th>
              <th className="px-4 py-3 text-left font-medium">Token</th>
              <th className="px-4 py-3 text-left font-medium">Chain</th>
              <th
                className="px-4 py-3 text-right font-medium cursor-pointer hover:text-text select-none"
                onClick={() => toggleSort("latestPrice")}
              >
                Price{sortIndicator("latestPrice")}
              </th>
              <th
                className="px-4 py-3 text-right font-medium cursor-pointer hover:text-text select-none"
                onClick={() => toggleSort("volume")}
              >
                Volume{sortIndicator("volume")}
              </th>
              <th
                className="px-4 py-3 text-right font-medium cursor-pointer hover:text-text select-none"
                onClick={() => toggleSort("change")}
              >
                Change{sortIndicator("change")}
              </th>
              <th
                className="px-4 py-3 text-right font-medium cursor-pointer hover:text-text select-none"
                onClick={() => toggleSort("tradeCount")}
              >
                Trades{sortIndicator("tradeCount")}
              </th>
              <th
                className="px-4 py-3 text-right font-medium cursor-pointer hover:text-text select-none"
                onClick={() => toggleSort("lastTradeTime")}
              >
                Last Trade{sortIndicator("lastTradeTime")}
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border">
            {allPairs.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="px-4 py-12 text-center text-text-secondary"
                >
                  <span className="inline-block w-2 h-2 rounded-full bg-primary animate-pulse mr-2" />
                  Waiting for trade data...
                </td>
              </tr>
            ) : (
              pairs.map((pair, index) => {
                const rank = safePage * PAGE_SIZE + index + 1;
                const isSelected = selectedToken === pair.address;
                const change = getChange(pair);
                const changePositive = change >= 0;

                return (
                  <tr
                    key={pair.address}
                    onClick={() => setSelectedToken(pair.address)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-primary/10"
                        : "hover:bg-surface/50"
                    }`}
                  >
                    <td className="px-4 py-2 text-text-secondary font-mono">
                      {rank}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-col">
                        <span className="font-medium text-text text-sm">
                          {pair.symbol ?? formatAddress(pair.address)}
                        </span>
                        {pair.symbol && (
                          <span className="text-text-secondary text-xs font-mono">
                            {formatAddress(pair.address)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                          CHAIN_COLORS[pair.chain] ?? "bg-gray-500/20 text-gray-400"
                        }`}
                      >
                        {pair.chain}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-text">
                      {formatPriceUsd(pair.latestPrice)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-text">
                      {formatVolume(pair.volume)}
                    </td>
                    <td
                      className={`px-4 py-2 text-right font-mono ${
                        changePositive ? "text-primary" : "text-sell"
                      }`}
                    >
                      {changePositive ? "+" : ""}
                      {change.toFixed(2)}%
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-text-secondary">
                      {pair.tradeCount}
                    </td>
                    <td className="px-4 py-2 text-right text-text-secondary whitespace-nowrap">
                      {formatTimeAgo(pair.lastTradeTime)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {allPairs.length > PAGE_SIZE && (
        <div className="flex items-center justify-between px-4 py-2 border-t border-border bg-surface shrink-0">
          <span className="text-text-secondary text-xs">
            {allPairs.length} tokens
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage(Math.max(0, safePage - 1))}
              disabled={safePage === 0}
              className="px-3 py-1 text-xs rounded border border-border text-text-secondary hover:text-text hover:border-text-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            >
              Prev
            </button>
            <span className="text-text-secondary text-xs">
              {safePage + 1} / {totalPages}
            </span>
            <button
              onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
              disabled={safePage >= totalPages - 1}
              className="px-3 py-1 text-xs rounded border border-border text-text-secondary hover:text-text hover:border-text-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
