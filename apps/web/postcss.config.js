/**
 * PostCSS configuration for Tailwind CSS v4.
 *
 * Uses the @tailwindcss/postcss plugin which is the v4 way of integrating
 * Tailwind into the build pipeline. Must use module.exports (CJS) because
 * Next.js loads PostCSS config via require().
 */
module.exports = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
