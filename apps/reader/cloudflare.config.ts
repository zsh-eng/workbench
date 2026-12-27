import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "reader",
    compatibilityDate: "2025-10-11",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "server/index.ts",
    workersDev: true,
    previewUrls: true,
    observability: {
      enabled: true,
    },
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    domains: ["reader.zsheng.app"],
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
