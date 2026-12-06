import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import stylex from "@stylexjs/unplugin";
import { alias, stylexAliases } from "./tools/alias.ts";
import { pierreKeepAlive } from "./tools/pierre-keep-alive.ts";

// The host that the dev server sends `/api` to; `scripts/v2/dev.mjs` gives its own.
const hostPort = process.env.MED_HOST_PORT ?? "4174";
const hostOrigin = `http://127.0.0.1:${hostPort}`;

/**
 * With `scripts/v2/dev.mjs`: a page that the reader opens by its address is
 * signed in, as if it came from the launch address. The dev server gives the
 * host's session cookie with the page, only for a navigation that the reader
 * made (typed, a bookmark, a reload), never for one that another site
 * started. The cookie is the host's own: HttpOnly and SameSite=Strict.
 */
const devSignIn = (): Plugin => ({
  name: "med-dev-sign-in",
  configureServer(server) {
    const token = process.env.MED_DEV_TOKEN;
    if (!token) return;
    const cookie = `med_session_${hostPort}`;
    server.middlewares.use((request, response, next) => {
      const byReader =
        request.method === "GET" &&
        request.headers["sec-fetch-dest"] === "document" &&
        request.headers["sec-fetch-site"] === "none";
      if (byReader && !request.headers.cookie?.includes(`${cookie}=`))
        response.setHeader(
          "Set-Cookie",
          `${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
        );
      next();
    });
  },
});

export default defineConfig({
  // The browser export uses document.createElement; workers need the table decoder.
  resolve: {
    alias: {
      ...alias,
      "decode-named-character-reference": createRequire(import.meta.url).resolve(
        "decode-named-character-reference",
      ),
    },
  },
  plugins: [
    pierreKeepAlive(),
    devSignIn(),
    // StyleX adds its rules to the app's own stylesheet: index.html's, or
    // main's in the demo, which imports main after it sets up. Without this
    // it picks the first CSS file, which can be a lazy route's.
    stylex.vite({
      useCSSLayers: true,
      aliases: stylexAliases,
      cssInjectionTarget: (file) => /(^|\/)(index|main)-[\w-]{8,}\.css$/.test(file),
    }),
    react(),
  ],
  optimizeDeps: {
    exclude: ["@pierre/diffs"],
    include: [
      "@pierre/diffs > lru_map",
      "@pierre/diffs > @pierre/patches",
      "@base-ui/react/combobox",
      "@base-ui/react/popover",
      "@base-ui/react/tabs",
      "@pierre/trees",
      // The Markdown worker's; the scan does not follow a worker's imports.
      "katex",
      "rehype-stringify",
      "unified",
    ],
  },
  worker: { format: "es" },
  build: { outDir: "dist/web", target: "es2022", sourcemap: true },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: hostOrigin,
        changeOrigin: true,
        // The live stream is a WebSocket.
        ws: true,
        configure(proxy) {
          proxy.on("proxyReq", (request) => request.setHeader("origin", hostOrigin));
          proxy.on("proxyReqWs", (request) => request.setHeader("origin", hostOrigin));
        },
      },
    },
  },
});
