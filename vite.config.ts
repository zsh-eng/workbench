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
    ignorePatterns: [
      "**/*.local/**",
      "apps/spaced2/docs/*_RESULTS.json",
      "apps/med/**",
      "apps/reader/worker-configuration.d.ts",
      "apps/reader/diagnostics/**",
      "**/dist/**",
    ],
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    plugins: ["eslint", "typescript", "react"],
    rules: {
      // The stores expose bound callbacks through method-shaped interfaces.
      "typescript/unbound-method": "off",
      // Explicit void also documents a layout read or a warmed lazy getter.
      "typescript/no-meaningless-void-operator": "off",
      "typescript/require-array-sort-compare": ["error", { ignoreStringArrays: true }],
    },
    overrides: [
      {
        // Bun types describe rejects matchers as synchronous. Await the actual rejection in tests.
        files: ["apps/spaced2/**/*.test.*"],
        rules: { "typescript/await-thenable": "off" },
      },
      {
        // Mock requests and HTML ranges use platform string conversions.
        files: ["**/*.test.*", "**/*.spec.*", "**/*-fixture.*"],
        rules: {
          "typescript/no-base-to-string": "off",
          // React's createElement overload requires children in the props object.
          "react/no-children-prop": "off",
        },
      },
      {
        files: ["**/*.mjs"],
        rules: {
          // Browser probes use DOM stringification and untyped tuple data.
          "typescript/no-base-to-string": "off",
          "typescript/restrict-template-expressions": "off",
          "typescript/require-array-sort-compare": "off",
        },
      },
    ],
    categories: {
      correctness: "error",
    },
    env: {
      browser: true,
    },
    ignorePatterns: ["apps/med/**", "**/*.local/**", "**/dist/**", "apps/reader/diagnostics/**"],
  },
});
