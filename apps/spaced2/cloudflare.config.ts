import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "spaced2",
    compatibilityDate: "2026-09-19",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "server/index.ts",
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    triggers: [
      triggers.fetch({
        pattern: "spaced2.zsheng.app/*",
        zone: "3c8968de3ec21966c6cf0a184c37124c",
      }),
    ],
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
