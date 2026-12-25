import { defineConfig } from "vite-plus";

export default defineConfig({
  // Keep Bun, Playwright, Workers and Med's multi-project suite in their own runners.
  test: {
    projects: [
      "apps/reader/vitest.config.ts",
      "packages/local-sync/vite.config.ts",
      "packages/text-highlighter/vite.config.ts",
    ],
  },
  fmt: {
    printWidth: 80,
    ignorePatterns: ["apps/spaced2/**"],
  },
  lint: {
    plugins: ["eslint", "typescript", "react"],
    categories: {
      correctness: "error",
    },
    env: {
      browser: true,
    },
    // Report the new React Compiler checks while existing code adopts them.
    rules: {
      "react/refs": "warn",
      "react/set-state-in-effect": "warn",
      "react/immutability": "warn",
      "react/purity": "warn",
      "react/incompatible-library": "warn",
    },
    ignorePatterns: [
      "apps/spaced2/**",
      "**/dist/**",
      "apps/reader/diagnostics/**",
    ],
  },
});
