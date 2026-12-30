import { defineConfig } from "vite-plus";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { pdfParserFallback, pdfResources } from "@workbench/pdf-runtime/build";

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [
    react(),
    pdfResources(dirname(require.resolve("pdfjs-dist/package.json")), {
      "textglide-LICENSE.txt": join(dirname(require.resolve("textglide")), "../LICENSE"),
    }),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      manifest: {
        name: "Papers",
        short_name: "Papers",
        description: "A personal library for reading and annotating papers.",
        display: "standalone",
        orientation: "any",
        theme_color: "#fbfaf7",
        background_color: "#fbfaf7",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      },
      strategies: "injectManifest",
      srcDir: "scripts/pwa",
      filename: "sw.ts",
      injectManifest: {
        globPatterns: [
          "**/*.{html,css,js,mjs,woff2,svg,png,wasm,bin,bcmap,icc,otf,ttf,pfb,txt}",
          "pdfjs/**/*",
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
  server: { port: 5291, strictPort: true },
  preview: { port: 4291, strictPort: true },
  worker: { format: "es", plugins: () => [pdfParserFallback()] },
  build: { target: "es2023", chunkSizeWarningLimit: 800 },
  optimizeDeps: {
    include: ["pdfjs-dist/legacy/build/pdf.mjs", "textglide", "dompurify", "marked", "katex"],
  },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
