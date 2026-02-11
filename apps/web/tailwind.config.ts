/**
 * Tailwind CSS v4 configuration.
 *
 * In Tailwind v4, the primary configuration is done through CSS (@theme directive
 * in globals.css). This TypeScript config file exists for compatibility but
 * delegates most configuration to the CSS-first approach.
 */
import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
};

export default config;
