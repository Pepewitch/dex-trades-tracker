/**
 * Chain filter selector component.
 *
 * Provides tab-style buttons to filter the trade table by blockchain:
 * - "All" — shows trades from all chains (selectedChain = null)
 * - "Solana" — shows only Solana trades
 * - "Base" — shows only Base trades
 *
 * The active tab is highlighted with the primary accent color (#00FFA7)
 * using an underline/border indicator. Clicking a tab updates the
 * selectedChain in the zustand store, which the TradeTable reacts to.
 */
"use client";

import { useTradeStore } from "@/hooks/useTradeStore";

/** Available chain filter options */
const CHAIN_OPTIONS: Array<{ label: string; value: string | null }> = [
  { label: "All", value: null },
  { label: "Solana", value: "solana" },
  { label: "Base", value: "base" },
];

/**
 * ChainSelector component — tab-style chain filter buttons.
 * Updates the global selectedChain state in the zustand store.
 */
export function ChainSelector() {
  const selectedChain = useTradeStore((s) => s.selectedChain);
  const setSelectedChain = useTradeStore((s) => s.setSelectedChain);

  return (
    <div className="flex items-center gap-1 bg-background rounded-lg p-1">
      {CHAIN_OPTIONS.map((option) => {
        const isActive = selectedChain === option.value;

        return (
          <button
            key={option.label}
            onClick={() => setSelectedChain(option.value)}
            className={`
              px-3 py-1.5 text-sm font-medium rounded-md transition-colors
              ${
                isActive
                  ? "bg-primary/10 text-primary border-b-2 border-primary"
                  : "text-text-secondary hover:text-text hover:bg-surface"
              }
            `}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
