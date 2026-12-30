import { defineConfig } from "cf/config";
export default defineConfig({
  worker: {
    name: "papers",
    compatibilityDate: "2026-12-22",
    workersDev: false,
    assets: { notFoundHandling: "single-page-application" },
  },
});
