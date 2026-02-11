import { describe, it, expect } from "bun:test";
import { computeUsdPrice } from "../src/utils/pricing";
import type { PricingTrade } from "../src/utils/pricing";

// ----- Known addresses -----

// Base chain stablecoins
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const BASE_USDbC = "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca";

// Base chain native
const BASE_WETH = "0x4200000000000000000000000000000000000006";

// Solana chain stablecoins
const SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// Solana chain native
const SOL_WSOL = "So11111111111111111111111111111111111111112";

// Arbitrary token addresses (not stablecoin, not native)
const SOME_TOKEN = "0x1234567890abcdef1234567890abcdef12345678";
const ANOTHER_TOKEN = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
const SOL_TOKEN = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

describe("computeUsdPrice", () => {
  // ===== 8 classification cases =====

  describe("Case 1a: stablecoin -> native (USDC -> WETH)", () => {
    it("should return ok with nativeUsdPrice derived from stable/native ratio", () => {
      // Swap 3000 USDC for 1 WETH => native price = 3000/1 = 3000 USD
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDC,
          decimals: 6,
          amount: "3000000000", // 3000 USDC
          symbol: "USDC",
        },
        tokenOut: {
          address: BASE_WETH,
          decimals: 18,
          amount: "1000000000000000000", // 1 WETH
          symbol: "WETH",
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(BASE_WETH);
      expect(result.data.priceUsd).toBe(3000);
      expect(result.data.volumeUsd).toBe(3000);
      expect(result.nativeUsdPrice).toBe(3000);
    });

    it("works with USDbC as the stablecoin side", () => {
      // Swap 1500 USDbC for 0.5 WETH => native price = 1500/0.5 = 3000 USD
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDbC,
          decimals: 6,
          amount: "1500000000", // 1500 USDbC
        },
        tokenOut: {
          address: BASE_WETH,
          decimals: 18,
          amount: "500000000000000000", // 0.5 WETH
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.priceUsd).toBe(3000);
      expect(result.nativeUsdPrice).toBe(3000);
    });
  });

  describe("Case 1b: native -> stablecoin (WETH -> USDC)", () => {
    it("should return ok with nativeUsdPrice derived from stable/native ratio", () => {
      // Swap 2 WETH for 6400 USDC => native price = 6400/2 = 3200 USD
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_WETH,
          decimals: 18,
          amount: "2000000000000000000", // 2 WETH
          symbol: "WETH",
        },
        tokenOut: {
          address: BASE_USDC,
          decimals: 6,
          amount: "6400000000", // 6400 USDC
          symbol: "USDC",
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(BASE_WETH);
      expect(result.data.priceUsd).toBe(3200);
      expect(result.data.volumeUsd).toBe(6400);
      expect(result.nativeUsdPrice).toBe(3200);
    });
  });

  describe("Case 2: stablecoin -> token (price in USD)", () => {
    it("should compute USD price from stablecoin amount", () => {
      // Swap 100 USDC for 50 TOKEN => price = 100/50 = 2.0, volume = 100
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDC,
          decimals: 6,
          amount: "100000000", // 100 USDC
          symbol: "USDC",
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "50000000000000000000", // 50 TOKEN
          symbol: "TOKEN",
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(SOME_TOKEN);
      expect(result.data.priceUsd).toBe(2.0);
      expect(result.data.volumeUsd).toBe(100);
      expect(result.nativeUsdPrice).toBeUndefined();
    });
  });

  describe("Case 3: token -> stablecoin (price in USD)", () => {
    it("should compute USD price from stablecoin amount received", () => {
      // Swap 200 TOKEN for 1000 USDC => price = 1000/200 = 5.0, volume = 1000
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "200000000000000000000", // 200 TOKEN
          symbol: "TOKEN",
        },
        tokenOut: {
          address: BASE_USDC,
          decimals: 6,
          amount: "1000000000", // 1000 USDC
          symbol: "USDC",
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(SOME_TOKEN);
      expect(result.data.priceUsd).toBe(5.0);
      expect(result.data.volumeUsd).toBe(1000);
      expect(result.nativeUsdPrice).toBeUndefined();
    });
  });

  describe("Case 4: native -> token (with native price)", () => {
    it("should compute price via native/USD", () => {
      // Swap 0.5 WETH for 1000 TOKEN, ETH price = 3000
      // price = (0.5/1000) * 3000 = 1.5, volume = 0.5 * 3000 = 1500
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_WETH,
          decimals: 18,
          amount: "500000000000000000", // 0.5 WETH
          symbol: "WETH",
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "1000000000000000000000", // 1000 TOKEN
          symbol: "TOKEN",
        },
      };

      const result = computeUsdPrice(trade, { base: 3000 });
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(SOME_TOKEN);
      expect(result.data.priceUsd).toBe(1.5);
      expect(result.data.volumeUsd).toBe(1500);
      expect(result.nativeUsdPrice).toBeUndefined();
    });
  });

  describe("Case 5: token -> native (with native price)", () => {
    it("should compute price via native/USD", () => {
      // Swap 500 TOKEN for 2 WETH, ETH price = 2500
      // price = (2/500) * 2500 = 10.0, volume = 2 * 2500 = 5000
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "500000000000000000000", // 500 TOKEN
          symbol: "TOKEN",
        },
        tokenOut: {
          address: BASE_WETH,
          decimals: 18,
          amount: "2000000000000000000", // 2 WETH
          symbol: "WETH",
        },
      };

      const result = computeUsdPrice(trade, { base: 2500 });
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(SOME_TOKEN);
      expect(result.data.priceUsd).toBe(10.0);
      expect(result.data.volumeUsd).toBe(5000);
      expect(result.nativeUsdPrice).toBeUndefined();
    });
  });

  describe("Case 4/5 without native price: should return skipped", () => {
    it("native -> token without native price is skipped", () => {
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_WETH,
          decimals: 18,
          amount: "1000000000000000000", // 1 WETH
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "5000000000000000000000", // 5000 TOKEN
        },
      };

      const result = computeUsdPrice(trade, {}); // no native price for "base"
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toContain("no native USD price");
      expect(result.reason).toContain("base");
    });

    it("token -> native without native price is skipped", () => {
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "5000000000000000000000", // 5000 TOKEN
        },
        tokenOut: {
          address: BASE_WETH,
          decimals: 18,
          amount: "1000000000000000000", // 1 WETH
        },
      };

      const result = computeUsdPrice(trade, { solana: 150 }); // has solana price, but not base
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toContain("no native USD price");
    });
  });

  describe("Case 6: token -> token (should return skipped)", () => {
    it("should be skipped with 'no quote token' reason", () => {
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "1000000000000000000000", // 1000 TOKEN_A
        },
        tokenOut: {
          address: ANOTHER_TOKEN,
          decimals: 18,
          amount: "2000000000000000000000", // 2000 TOKEN_B
        },
      };

      const result = computeUsdPrice(trade, { base: 3000 });
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toBe("no quote token in trade");
    });
  });

  // ===== Edge cases =====

  describe("Edge cases", () => {
    it("zero amountIn returns skipped with 'zero amount'", () => {
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDC,
          decimals: 6,
          amount: "0", // zero
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "50000000000000000000",
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toBe("zero amount");
    });

    it("zero amountOut returns skipped with 'zero amount'", () => {
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDC,
          decimals: 6,
          amount: "100000000", // 100 USDC
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "0", // zero
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toBe("zero amount");
    });

    it("amounts resulting in Infinity price are skipped", () => {
      // Very tiny amountOut that leads to an extremely large but finite number
      // won't trigger Infinity. Instead, use a scenario where JS produces Infinity.
      // Number("1e+1000") overflows to Infinity in JS.
      // amtIn = 1e+1000 / 10^6 = Infinity, amtOut = 1, price = Infinity/1 = Infinity
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDC,
          decimals: 6,
          amount: "1" + "0".repeat(1000), // 1e1000 - overflows to Infinity
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "1000000000000000000", // 1 TOKEN
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toContain("invalid price");
    });

    it("amounts resulting in NaN price are skipped", () => {
      // If both amounts overflow to Infinity, price = Infinity / Infinity = NaN
      const trade: PricingTrade = {
        chain: "base",
        tokenIn: {
          address: BASE_USDC,
          decimals: 6,
          amount: "1" + "0".repeat(1000),
        },
        tokenOut: {
          address: SOME_TOKEN,
          decimals: 18,
          amount: "1" + "0".repeat(1000),
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("skipped");
      if (result.status !== "skipped") return;
      expect(result.reason).toContain("invalid price");
    });

    it("Solana chain: USDC -> SOL (cross-chain works)", () => {
      // Swap 300 USDC for 2 SOL => native price = 300/2 = 150 USD
      const trade: PricingTrade = {
        chain: "solana",
        tokenIn: {
          address: SOL_USDC,
          decimals: 6,
          amount: "300000000", // 300 USDC
          symbol: "USDC",
        },
        tokenOut: {
          address: SOL_WSOL,
          decimals: 9,
          amount: "2000000000", // 2 SOL
          symbol: "SOL",
        },
      };

      const result = computeUsdPrice(trade, {});
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.tokenAddress).toBe(SOL_WSOL);
      expect(result.data.priceUsd).toBe(150);
      expect(result.data.volumeUsd).toBe(300);
      expect(result.nativeUsdPrice).toBe(150);
    });
  });
});
