/**
 * Next.js configuration for the DEX Trade Monitor web application.
 *
 * Key settings:
 * - transpilePackages: Ensures workspace packages (like @trade-monitor/shared)
 *   are properly compiled by Next.js, since they use TypeScript source directly.
 */
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Needed for workspace packages — Next.js needs to transpile TypeScript
  // from the shared package since it exports raw .ts source files.
  transpilePackages: ["@trade-monitor/shared"],

  webpack: (config) => {
    // The shared package uses .js extensions in its TypeScript imports
    // (e.g. export * from "./types/index.js") which is standard Node ESM,
    // but webpack needs to resolve these to .ts source files.
    config.resolve.extensionAlias = {
      ".js": [".ts", ".js"],
      ".jsx": [".tsx", ".jsx"],
    };
    return config;
  },
};

export default nextConfig;
