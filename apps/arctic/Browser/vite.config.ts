import { readFileSync } from "node:fs";
import { defineConfig, lazyPlugins } from "vite-plus";
import react from "@vitejs/plugin-react";

// The shared API trusts http://localhost:5186 in local development.
export default defineConfig({
  plugins: lazyPlugins(() => [
    react(),
    {
      // Vite copies ignored files too. Keep personal public/seed data
      // out of every release, including local production previews.
      name: "arctic-public-assets",
      apply: (config, env) =>
        env.command === "build" &&
        !config.build?.lib &&
        config.publicDir !== false,
      generateBundle() {
        for (const fileName of [
          "_headers",
          "appearance.js",
          "favicon.png",
          "icon-64.png",
          "icon-180.png",
          "icon-192.png",
          "icon-512.png",
          "manifest.webmanifest",
          "sw.js",
        ]) {
          this.emitFile({
            type: "asset",
            fileName,
            source: readFileSync(
              new URL("./public/" + fileName, import.meta.url),
            ),
          });
        }
      },
    },
    {
      // Names the checkout that the dev server runs from. The e2e global
      // setup refuses a reused server from another worktree or app.
      name: "e2e-marker",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use("/__e2e", (_request, response) => {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ root: server.config.root }));
        });
      },
    },
  ]),
  server: { host: "localhost", port: 5186, strictPort: true },
  preview: { host: "localhost", port: 5186, strictPort: true },
  build: { target: "es2022", copyPublicDir: false },
  // Workspace packages with a React peer (local-sync/react) use this app's React.
  resolve: { dedupe: ["react", "react-dom"] },
});
