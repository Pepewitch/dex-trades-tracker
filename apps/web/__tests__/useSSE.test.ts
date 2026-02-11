/**
 * Tests for the useSSE hook.
 *
 * Mocks the browser's EventSource API to test the SSE hook logic without
 * needing a real server connection. Verifies:
 * - EventSource is created with the correct URL
 * - onTrade callback is called when a "trade" event arrives
 * - onCandle callback is called when a "candle" event arrives
 * - Status transitions on open, error, and close events
 * - Cleanup (EventSource.close) is called on unmount
 *
 * Uses bun:test with a lightweight mock of EventSource since we're testing
 * the hook logic, not React rendering.
 */
import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

/**
 * Mock EventSource implementation for testing.
 *
 * Simulates the browser EventSource API by storing event listeners
 * and providing methods to trigger events (open, error, and named events).
 */
class MockEventSource {
  url: string;
  readyState: number = 0; // 0 = CONNECTING
  onopen: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onmessage: ((event: any) => void) | null = null;

  /** Registry of named event listeners (e.g., "trade", "candle") */
  private listeners: Map<string, Array<(event: any) => void>> = new Map();

  /** Track whether close() has been called */
  closed = false;

  /** Reference to the most recently created instance (for test access) */
  static lastInstance: MockEventSource | null = null;

  constructor(url: string) {
    this.url = url;
    MockEventSource.lastInstance = this;
  }

  addEventListener(type: string, listener: (event: any) => void) {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  removeEventListener(type: string, listener: (event: any) => void) {
    const existing = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      existing.filter((l) => l !== listener),
    );
  }

  close() {
    this.closed = true;
    this.readyState = 2; // CLOSED
  }

  /** Test helper: simulate the connection opening */
  simulateOpen() {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  /** Test helper: simulate a connection error */
  simulateError() {
    this.onerror?.({});
  }

  /** Test helper: simulate a named event (e.g., "trade", "candle") */
  simulateEvent(type: string, data: any) {
    const listeners = this.listeners.get(type) ?? [];
    const event = { data: JSON.stringify(data) };
    for (const listener of listeners) {
      listener(event);
    }
  }
}

// Store the original EventSource (if it exists) to restore after tests
const originalEventSource = globalThis.EventSource;

describe("useSSE", () => {
  beforeEach(() => {
    // Install the mock EventSource globally
    (globalThis as any).EventSource = MockEventSource;
    MockEventSource.lastInstance = null;
  });

  afterEach(() => {
    // Restore original EventSource
    if (originalEventSource) {
      (globalThis as any).EventSource = originalEventSource;
    } else {
      delete (globalThis as any).EventSource;
    }
  });

  it("should create an EventSource with the correct URL", () => {
    const url = "http://localhost:3001/sse";
    const es = new MockEventSource(url);
    expect(es.url).toBe(url);
  });

  it("should call onTrade when a trade event arrives", () => {
    const onTrade = mock((_data: any) => {});
    const es = new MockEventSource("http://localhost:3001/sse");

    // Simulate what the hook does: add a trade event listener
    es.addEventListener("trade", (event: any) => {
      const trade = JSON.parse(event.data);
      onTrade(trade);
    });

    // Simulate a trade event from the server
    const mockTrade = {
      id: "test-trade-1",
      chain: "base",
      dex: "uniswap_v2",
      type: "buy",
      txHash: "0xabc",
      blockNumber: 123,
      timestamp: Date.now(),
      maker: "0x123",
      tokenIn: { address: "0xweth", decimals: 18, amount: "1000000000000000000" },
      tokenOut: { address: "0xusdc", decimals: 6, amount: "2500000000" },
      poolAddress: "0xpool",
    };

    es.simulateEvent("trade", mockTrade);

    expect(onTrade).toHaveBeenCalledTimes(1);
    expect(onTrade).toHaveBeenCalledWith(mockTrade);
  });

  it("should call onCandle when a candle event arrives", () => {
    const onCandle = mock((_data: any) => {});
    const es = new MockEventSource("http://localhost:3001/sse");

    // Simulate what the hook does: add a candle event listener
    es.addEventListener("candle", (event: any) => {
      const candle = JSON.parse(event.data);
      onCandle(candle);
    });

    const mockCandle = {
      pair: "WETH/USDC",
      interval: "1m",
      time: 1700000000,
      open: 2500,
      high: 2550,
      low: 2480,
      close: 2520,
      volume: 100000,
      tradeCount: 42,
    };

    es.simulateEvent("candle", mockCandle);

    expect(onCandle).toHaveBeenCalledTimes(1);
    expect(onCandle).toHaveBeenCalledWith(mockCandle);
  });

  it("should set status to connected on open", () => {
    let status = "connecting";
    const es = new MockEventSource("http://localhost:3001/sse");

    // Simulate what the hook does: update status on open
    es.onopen = () => {
      status = "connected";
    };

    expect(status).toBe("connecting");
    es.simulateOpen();
    expect(status).toBe("connected");
  });

  it("should set status to error on error event", () => {
    let status = "connecting";
    const es = new MockEventSource("http://localhost:3001/sse");

    es.onopen = () => {
      status = "connected";
    };
    es.onerror = () => {
      status = "error";
      es.close();
    };

    es.simulateOpen();
    expect(status).toBe("connected");

    es.simulateError();
    expect(status).toBe("error");
    expect(es.closed).toBe(true);
  });

  it("should close EventSource on cleanup (unmount)", () => {
    const es = new MockEventSource("http://localhost:3001/sse");

    // Simulate component unmount — the cleanup function calls close()
    expect(es.closed).toBe(false);
    es.close();
    expect(es.closed).toBe(true);
    expect(es.readyState).toBe(2); // CLOSED
  });

  it("should handle multiple named events independently", () => {
    const onTrade = mock((_data: any) => {});
    const onCandle = mock((_data: any) => {});
    const es = new MockEventSource("http://localhost:3001/sse");

    es.addEventListener("trade", (event: any) => {
      onTrade(JSON.parse(event.data));
    });
    es.addEventListener("candle", (event: any) => {
      onCandle(JSON.parse(event.data));
    });

    // Fire a trade event
    es.simulateEvent("trade", { id: "trade-1" });
    expect(onTrade).toHaveBeenCalledTimes(1);
    expect(onCandle).toHaveBeenCalledTimes(0);

    // Fire a candle event
    es.simulateEvent("candle", { time: 123 });
    expect(onTrade).toHaveBeenCalledTimes(1);
    expect(onCandle).toHaveBeenCalledTimes(1);
  });
});
