import { precacheReport } from "@workbench/background-activity/precache-report";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite-plus";
import { VitePWA } from "vite-plugin-pwa";

const report = precacheReport();

export default defineConfig({
  cacheDir: process.env.VITE_SHARED_API_URL ? "node_modules/.vite-shared" : undefined,
  // Scan the app and its lazy card renderer, not local optimizer reports.
  // Discovering maths or syntax highlighting mid-review reloads the page.
  optimizeDeps: {
    entries: ["index.html", "src/lib/markdown/{render,highlight}.ts"],
  },
  server: { proxy: { "/api": "http://127.0.0.1:8791" } },
  plugins: [
    react(),
    tailwindcss(),
    report.plugin,
    VitePWA({
      // The app registers the worker itself (src/lib/app-update.ts) and
      // decides when a new version takes over: never during a review.
      registerType: "prompt",
      injectRegister: false,
      strategies: "injectManifest",
      srcDir: "scripts/pwa",
      filename: "sw.ts",
      injectManifest: {
        manifestTransforms: [report.transform],
        globPatterns: [
          "**/*.{js,css,html}",
          // The page's own icons, and the one that Add to Home Screen takes
          // on iOS. Browsers fetch the manifest's icons when they install,
          // so of those only the two that every install uses are here.
          "{manifest.webmanifest,favicon.ico,telescope.svg,apple-touch-icon-180x180.png,pwa-192x192.png,pwa-512x512.png}",
        ],
        // The Elements page is a development tool; installs do not fetch it.
        globIgnores: ["**/node_modules/**/*", "**/ElementsRoutes-*.js"],
      },
      // The icons come from `globPatterns`.
      includeManifestIcons: false,
      manifest: {
        // Chrome's identity for an install: the start URL it used before.
        id: "/",
        name: "Spaced",
        short_name: "Spaced",
        description: "Spaced is an app for spaced repetition using flashcards",
        theme_color: "#06B6D4",
        // Android's splash screen: the light page colour (bg-muted).
        background_color: "#f5f5f5",
        icons: [
          {
            src: "pwa-64x64.png",
            sizes: "64x64",
            type: "image/png",
          },
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        // Chrome's richer install dialog. Not precached.
        screenshots: [
          {
            src: "/screenshots/review-wide.jpg",
            sizes: "1280x757",
            type: "image/jpeg",
            form_factor: "wide",
            label: "A card to review, with its answer beside it",
          },
          {
            src: "/screenshots/review-narrow.jpg",
            sizes: "780x1540",
            type: "image/jpeg",
            form_factor: "narrow",
            label: "A card to review on a phone",
          },
        ],
      },
    }),
  ],
  // The Markdown worker (src/lib/markdown) loads KaTeX and the highlighter
  // as chunks of its own, only for a card that needs them.
  worker: { format: "es" },
  build: {
    target: "esnext",
    rolldownOptions: {
      output: {
        // Keep lazy screens and the Markdown worker out of the first load.
        // Shared code must not import the entry, which names every lazy chunk.
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: "vendor", tags: ["$initial"], test: /node_modules[\\/]|^\0/ },
            {
              tags: ["$initial"],
              test: (id) => !id.includes("node_modules"),
              debugName: "shared",
              name(id, graph) {
                // Follow static importers back to a lazy screen. Elements
                // can import the whole app and must not decide its chunks.
                const seen = new Set([id]);
                for (const module of seen) {
                  const info = graph.getModuleInfo(module);
                  if (!info) continue;
                  if (info.dynamicImporters.length && !module.includes("/src/elements/"))
                    return "shared";
                  for (const importer of info.importers) seen.add(importer);
                }
              },
            },
          ],
        },
      },
    },
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
