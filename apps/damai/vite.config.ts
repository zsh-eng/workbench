import { pluginBoundaries } from "./scripts/plugin-boundaries";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { defineConfig, lazyPlugins } from "vite-plus";
import react from "@vitejs/plugin-react";
import stylex from "@stylexjs/unplugin";
import { VitePWA } from "vite-plugin-pwa";
import { pdfParserFallback, pdfResources } from "@workbench/pdf-runtime/build";

const require = createRequire(import.meta.url);

export default defineConfig(({ mode }) => ({
  define: { __MARKDOWN_SOURCE_PREVIEWS__: JSON.stringify(mode === "desktop") },
  plugins: process.env.VITEST
    ? []
    : lazyPlugins(() => [
        stylex.vite({
          useCSSLayers: true,
          cssInjectionTarget: (file) => /(^|\/)(index|main)-[\w-]{8,}\.css$/.test(file),
        }),
        react(),
        pluginBoundaries(mode === "desktop", mode === "fixtures"),
        pdfResources(dirname(require.resolve("pdfjs-dist/package.json"))),
        ...(mode === "desktop"
          ? []
          : [
              VitePWA({
                registerType: "prompt",
                injectRegister: false,
                manifest: {
                  name: "Damai",
                  short_name: "Damai",
                  description: "Your workspace for Markdown notes and files.",
                  display: "standalone",
                  theme_color: "#fdfdfc",
                  background_color: "#fdfdfc",
                  icons: [
                    { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
                    { src: "/icon-192.png", type: "image/png", sizes: "192x192" },
                    { src: "/icon-512.png", type: "image/png", sizes: "512x512" },
                    {
                      src: "/icon-maskable.png",
                      type: "image/png",
                      sizes: "512x512",
                      purpose: "maskable",
                    },
                  ],
                },
                workbox: {
                  skipWaiting: false,
                  globPatterns: [
                    "**/*.{html,css,js,mjs,woff2,svg,png,wasm}",
                    "*-LICENSE.txt",
                    "pdfjs/**/*",
                  ],
                  maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
                  navigateFallbackDenylist: [/^\/api\//],
                },
              }),
            ]),
      ]),
  server: { port: 5277, strictPort: true },
  preview: { port: 4277, strictPort: true },
  worker: { format: "es", plugins: () => [pdfParserFallback()] },
  build: {
    outDir: mode === "fixtures" ? "dist-fixtures" : "dist",
    target: "es2023",
    chunkSizeWarningLimit: 550,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Preload the editor and React in parallel. Keep Vim synchronous so
          // the first key works, and reuse both chunks across app updates.
          groups: [
            {
              name: "editor",
              // lang-markdown imports HTML, which imports JS and CSS. Keep
              // those grammars lazy even though the editor itself is eager.
              // Keep CodeMirror's DOM and key helpers here too. If they land
              // alongside Vim setup, the editor imports its own initializer.
              includeDependenciesRecursively: false,
              tags: ["$initial"],
              test: /node_modules[\\/](?:@codemirror|@lezer|@replit|crelt|w3c-keyname)[\\/]/,
            },
            {
              name: "framework",
              test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]|vite\/preload-helper/,
            },
          ],
        },
      },
    },
  },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
}));
