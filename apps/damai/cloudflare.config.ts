import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "damai",
    compatibilityDate: "2026-12-22",
    workersDev: false,
    previewUrls: false,
    domains: ["damai.zsheng.app"],
    assets: { notFoundHandling: "single-page-application" },
  },
});
