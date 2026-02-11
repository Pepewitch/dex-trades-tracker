"use client";

import { useEffect, useRef, useMemo, useState, useCallback } from "react";
import { useTradeStore } from "@/hooks/useTradeStore";
import type { CandleInterval } from "@trade-monitor/shared";
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";

interface TradeChartProps {
  pair?: string;
  interval?: CandleInterval;
  isLoading?: boolean;
}

/** Compute Simple Moving Average over `period` candle closes */
function computeSMA(closes: number[], period: number): (number | null)[] {
  const result: (number | null)[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) {
        sum += closes[j];
      }
      result.push(sum / period);
    }
  }
  return result;
}

interface OHLCData {
  open: number;
  high: number;
  low: number;
  close: number;
}

export function TradeChart({ pair, interval = "1m", isLoading }: TradeChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const smaSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);

  const [showSMA, setShowSMA] = useState(false);
  const [crosshairData, setCrosshairData] = useState<OHLCData | null>(null);

  const allCandles = useTradeStore((s) => s.candles);
  const historicalCandles = useTradeStore((s) => s.historicalCandles);

  const candles = useMemo(() => {
    const hKey = pair ? `${pair}:${interval}` : undefined;
    const historical = hKey ? historicalCandles[hKey] : undefined;

    const realtimeForPair = pair
      ? allCandles.filter((c) => c.pair === pair && c.interval === interval)
      : allCandles;

    if (!historical || historical.length === 0) return realtimeForPair;

    // historicalCandles already includes SSE-upserted candles from the store,
    // so it's the authoritative source when available
    return historical;
  }, [allCandles, historicalCandles, pair, interval]);

  // Compute SMA data
  const smaData = useMemo(() => {
    if (!showSMA || candles.length === 0) return [];
    const closes = candles.map((c) => c.close);
    const smaValues = computeSMA(closes, 20);
    return candles
      .map((c, i) => ({
        time: c.time as Time,
        value: smaValues[i],
      }))
      .filter((d): d is { time: Time; value: number } => d.value !== null);
  }, [candles, showSMA]);

  // Initialize chart on mount, clean up on unmount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let chart: IChartApi | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let cancelled = false;

    import("lightweight-charts").then((mod) => {
      if (cancelled || !containerRef.current) return;

      const { createChart, ColorType } = mod;

      chart = createChart(container, {
        width: container.clientWidth,
        height: container.clientHeight,
        layout: {
          background: { type: ColorType.Solid, color: "#1a1a2e" },
          textColor: "#71717a",
        },
        grid: {
          vertLines: { color: "#2a2a3e" },
          horzLines: { color: "#2a2a3e" },
        },
        crosshair: {
          vertLine: { color: "#00FFA7", width: 1, style: 2 },
          horzLine: { color: "#00FFA7", width: 1, style: 2 },
        },
        rightPriceScale: {
          borderColor: "#2a2a3e",
        },
        timeScale: {
          borderColor: "#2a2a3e",
          timeVisible: true,
          secondsVisible: false,
        },
      });

      chartRef.current = chart;

      const candleSeries = chart.addCandlestickSeries({
        upColor: "#00FFA7",
        downColor: "#ef5350",
        borderUpColor: "#00FFA7",
        borderDownColor: "#ef5350",
        wickUpColor: "#00FFA7",
        wickDownColor: "#ef5350",
      });
      candleSeriesRef.current = candleSeries;

      const volumeSeries = chart.addHistogramSeries({
        color: "#42a5f5",
        priceFormat: { type: "volume" },
        priceScaleId: "",
      });

      volumeSeries.priceScale().applyOptions({
        scaleMargins: {
          top: 0.8,
          bottom: 0,
        },
      });
      volumeSeriesRef.current = volumeSeries;

      // SMA line series
      const smaSeries = chart.addLineSeries({
        color: "#ffa726",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      smaSeriesRef.current = smaSeries;

      // Crosshair move handler for OHLC legend
      chart.subscribeCrosshairMove((param) => {
        if (!param.time || !param.seriesData) {
          setCrosshairData(null);
          return;
        }
        const data = param.seriesData.get(candleSeries) as any;
        if (data) {
          setCrosshairData({
            open: data.open,
            high: data.high,
            low: data.low,
            close: data.close,
          });
        }
      });

      resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          chart!.applyOptions({ width, height });
        }
      });
      resizeObserver.observe(container);
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (chart) {
        chart.remove();
        chartRef.current = null;
        candleSeriesRef.current = null;
        volumeSeriesRef.current = null;
        smaSeriesRef.current = null;
      }
    };
  }, [pair, interval]);

  // Update chart data when candles change
  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return;

    const chartData = candles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const volumeData = candles.map((c) => ({
      time: c.time as Time,
      value: c.volume,
      color: c.close >= c.open ? "#00FFA744" : "#ef535044",
    }));

    candleSeriesRef.current.setData(chartData);
    volumeSeriesRef.current?.setData(volumeData);
  }, [candles]);

  // Update SMA line data
  useEffect(() => {
    if (!smaSeriesRef.current) return;
    if (showSMA && smaData.length > 0) {
      smaSeriesRef.current.setData(smaData);
      smaSeriesRef.current.applyOptions({ visible: true });
    } else {
      smaSeriesRef.current.setData([]);
      smaSeriesRef.current.applyOptions({ visible: false });
    }
  }, [smaData, showSMA]);

  return (
    <div ref={containerRef} className="relative w-full h-full">
      {/* Loading spinner overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-surface/80 z-10">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {/* OHLC crosshair legend */}
      {crosshairData && (
        <div className="absolute top-2 left-2 z-10 flex gap-3 text-xs font-mono bg-surface/80 px-2 py-1 rounded">
          <span className="text-text-secondary">
            O <span className="text-text">{crosshairData.open.toPrecision(6)}</span>
          </span>
          <span className="text-text-secondary">
            H <span className="text-text">{crosshairData.high.toPrecision(6)}</span>
          </span>
          <span className="text-text-secondary">
            L <span className="text-text">{crosshairData.low.toPrecision(6)}</span>
          </span>
          <span className="text-text-secondary">
            C <span className="text-text">{crosshairData.close.toPrecision(6)}</span>
          </span>
        </div>
      )}

      {/* SMA toggle */}
      <button
        onClick={() => setShowSMA((v) => !v)}
        className={`absolute top-2 right-2 z-10 px-2 py-1 text-xs rounded font-medium transition-colors ${
          showSMA
            ? "bg-[#ffa726]/20 text-[#ffa726]"
            : "bg-surface/80 text-text-secondary hover:text-text"
        }`}
      >
        SMA(20)
      </button>

      {candles.length === 0 && !isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-surface">
          <div className="text-center">
            <div className="text-text-secondary text-lg mb-2">
              No candle data yet
            </div>
            <div className="text-text-secondary text-sm">
              Waiting for trades to build candlestick data...
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
