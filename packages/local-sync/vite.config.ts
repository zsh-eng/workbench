import { defineConfig } from "vite-plus";

export default defineConfig({
  test: { environment: "node", include: ["test/**/*.test.ts"] },
  pack: {
    fixedExtension: false,
    entry: [
      "src/index.ts",
      "src/dexie/index.ts",
      "src/hono/index.ts",
      "src/react/index.ts",
    ],
    format: ["esm"],
    dts: true,
    clean: true,
    sourcemap: true,
    deps: {
      resolveDepSubpath: true,
      neverBundle: ["zod", "dexie", "hono", "@hono/zod-validator", "react"],
    },
    target: false,
  },
});
