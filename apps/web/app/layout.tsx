/**
 * Root layout for the DEX Trade Monitor application.
 *
 * Sets up the HTML document shell with:
 * - Dark theme (class="dark" on <html>)
 * - Dark background and light text via Tailwind utility classes
 * - Global CSS imports (Tailwind + custom styles)
 * - SEO metadata (title, description)
 *
 * All pages in the app inherit this layout, which provides the consistent
 * dark-themed shell with the #0a0a14 background color.
 */
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DEX Trade Monitor",
  description: "Real-time DEX trade monitoring dashboard",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="bg-background text-text min-h-screen">
        {children}
      </body>
    </html>
  );
}
