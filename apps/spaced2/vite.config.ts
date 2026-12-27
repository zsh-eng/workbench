import { cloudflare } from "@cloudflare/vite-plugin";
import { precacheReport } from "@workbench/background-activity/precache-report";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite-plus";
import { VitePWA } from "vite-plugin-pwa";

import { runtimeAssets } from "./scripts/pwa/assets";

const report = precacheReport({
  runtime: [runtimeAssets],
  excluded: [
    // Install previews, alternate install icons and Vite's unused logo.
    /^\/screenshots\/[^/]+\.(?:png|jpe?g)$/,
    /^\/(?:pwa-64x64\.png|maskable-icon-512x512\.png|vite\.svg)$/,
  ],
});

export default defineConfig(({ command, isPreview }) => ({
  cacheDir: process.env.VITE_SHARED_API_URL ? "node_modules/.vite-shared" : undefined,
  // Scan the app and its lazy card renderer, not local optimizer reports.
  // Discovering maths or syntax highlighting mid-review reloads the page.
  optimizeDeps: {
    entries: ["index.html", "src/lib/markdown/{render,highlight}.ts"],
  },
  server: isPreview ? {} : { proxy: { "/api": "http://127.0.0.1:8791" } },
  plugins: [
    ...(command === "build" || isPreview ? [cloudflare()] : []),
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
          "assets/{clock,cards,plant}-*.webp",
          // The page's own icons, and the one that Add to Home Screen takes
          // on iOS. Browsers fetch the manifest's icons when they install,
          // so of those only the two that every install uses are here.
          "{manifest.webmanifest,favicon.ico,telescope.svg,apple-touch-icon-180x180.png,pwa-192x192.png,pwa-512x512.png}",
        ],
        // The Elements page is a development tool; installs do not fetch it.
        globIgnores: ["**/node_modules/**/*", "**/ElementsRoutes-*.{js,css}"],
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
  environments: {
    client: {
      build: {
        target: "esnext",
        rolldownOptions: {
          output: {
            // The entry names every route. Keep shared code out of it, so
            // changing a single route cannot invalidate all the other screens.
            codeSplitting: {
              includeDependenciesRecursively: false,
              groups: [
                {
                  // React changes less often than the rest of the UI libraries.
                  name: "react",
                  priority: 10,
                  test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                },
                { name: "vendor", priority: 8, tags: ["$initial"], test: /node_modules[\\/]|^\0/ },
                {
                  // Keep chart dependencies independent of the app's data and UI.
                  name: "charts",
                  test: /node_modules\/recharts\//,
                  includeDependenciesRecursively: true,
                },
                {
                  // Keep changes to sync and update policy local to the shell,
                  // Profile and Import. Review and the charts don't use them.
                  name: "sync",
                  priority: 5,
                  tags: ["$initial"],
                  test: /\/src\/(?:lib\/(?:sync\/(?:engine|server)|app-update|update-policy)|components\/(?:sync-status|nav\/spaced-icon|update-pill))\.tsx?$/,
                },
                {
                  name: "review",
                  priority: 5,
                  tags: ["$initial"],
                  test: /\/src\/(?:routes\/Review\.tsx|components\/review\/)/,
                },
                {
                  // Both Review and the card tables open the same editor.
                  // Only its small launcher belongs on the initial path.
                  name: "editor",
                  priority: 5,
                  test: /\/edit-flashcard-responsive\.tsx$/,
                },
                {
                  // Leave the lazy menu and sign-in imports beside the routes.
                  // Their hashes must not flow into the shared sync and UI code.
                  name: "shared",
                  tags: ["$initial"],
                  test: (id) =>
                    /\/(?:src|packages)\//.test(id) &&
                    !/\/(?:main|App|command-shortcut|session-expired-banner)\.tsx$/.test(id),
                },
                {
                  name: "library",
                  test: /\/src\/(?:routes\/(?:Decks?|AllCards|SuspendedCards|Saved)Route|components\/(?:cards-table|deck\/|search-bar|return-to-top))/,
                },
              ],
            },
          },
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
}));
