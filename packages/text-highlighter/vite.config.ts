import { defineConfig } from "vite-plus";

export default defineConfig({
  test: { environment: "happy-dom", include: ["test/**/*.test.ts"] },
  pack: {
    fixedExtension: false,
    entry: ["src/index.ts", "src/pen/index.ts", "src/react/index.ts"],
    format: ["cjs", "esm"],
    dts: true,
    clean: true,
    sourcemap: true,
    deps: {
      resolveDepSubpath: true,
      neverBundle: ["react"],
    },
    target: false,
  },
});
