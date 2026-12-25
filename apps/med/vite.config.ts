import { createRequire } from "node:module";
import { defineConfig, type Plugin, lazyPlugins } from "vite-plus";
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
  fmt: {
    ignorePatterns: [
      "dist/**",
      "node_modules/**",
      ".benchmarks/**",
      "scripts/perf/baseline.json",
      ".test-artifacts/**",
      "docs/validation/highlighters-comparison.html",
      "upstream/**",
      "src/shared/hunk/**",
      "tests/fixtures/highlighting/**",
      "tests/review/upstream/**",
    ],
  },
  lint: {
    categories: { correctness: "error" },
    options: { typeAware: true, typeCheck: true },
    plugins: ["typescript", "react", "vitest", "jsx-a11y", "import"],
    jsPlugins: [{ name: "stylex", specifier: "@stylexjs/eslint-plugin" }],
    ignorePatterns: [
      "dist/**",
      "node_modules/**",
      ".benchmarks/**",
      ".test-artifacts/**",
      "upstream/**",
      "src/shared/hunk/**",
      "tests/review/upstream/**",
    ],
    rules: {
      // The stores expose bound callbacks through method-shaped interfaces.
      "typescript/unbound-method": "off",
      // Explicit void also documents a layout read or a warmed lazy getter.
      "typescript/no-meaningless-void-operator": "off",
      "typescript/require-array-sort-compare": ["error", { ignoreStringArrays: true }],
      // Splitters implement arrow keys and must be focusable.
      "jsx-a11y/no-noninteractive-tabindex": ["error", { roles: ["separator"] }],
      "jsx-a11y/prefer-tag-over-role": "off",
      "stylex/valid-styles": "error",
      "stylex/valid-shorthands": "error",
      "stylex/no-conflicting-props": "error",
      "stylex/no-nonstandard-styles": "error",
      "stylex/no-legacy-contextual-styles": "error",
      "import/default": "off",
    },
    overrides: [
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
      {
        files: ["src/v2/**", "tests/v2/**"],
        plugins: [
          "typescript",
          "react",
          "vitest",
          "jsx-a11y",
          "import",
          "promise",
          "unicorn",
          "oxc",
        ],
        rules: {
          "import/no-relative-parent-imports": "error",
          "import/no-cycle": "error",
          "import/no-duplicates": "error",
          "typescript/consistent-type-imports": "error",
          "promise/catch-or-return": "error",
          "react/forbid-dom-props": [
            "error",
            {
              forbid: [
                {
                  propName: "style",
                  message: "Style v2 with StyleX: stylex.create and stylex.props.",
                },
                {
                  propName: "className",
                  message: "Style v2 with StyleX: stylex.create and stylex.props.",
                },
              ],
            },
          ],
          "react/rules-of-hooks": "error",
          "react/exhaustive-deps": "error",
          "react/exhaustive-effect-dependencies": "error",
          "react/set-state-in-effect": "error",
          "react/no-deriving-state-in-effects": "error",
          "react/set-state-in-render": "error",
          "react/refs": "error",
          "react/purity": "error",
          "react/immutability": "error",
          "react/static-components": "error",
          "react/memo-dependencies": "error",
          "react/no-unstable-nested-components": "error",
          "react/jsx-no-useless-fragment": "error",
          "react/button-has-type": "error",
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "react",
                  importNames: ["default", "useEffect", "useLayoutEffect", "useInsertionEffect"],
                  message:
                    "A v2 component has no effect. Use an event handler, a value derived in render, a ref callback (@/v2/effects/focus), or a named hook (@/v2/effects, or a use-*.ts module). See src/v2/README.md, Effects.",
                },
              ],
            },
          ],
          "stylex/no-unused": "error",
        },
      },
      { files: ["src/v2/**/use-*.ts"], rules: { "no-restricted-imports": "off" } },
    ],
  },
  // The browser export uses document.createElement; workers need the table decoder.
  resolve: {
    alias: {
      ...alias,
      "decode-named-character-reference": createRequire(import.meta.url).resolve(
        "decode-named-character-reference",
      ),
    },
  },
  plugins: lazyPlugins(() => [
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
  ]),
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
