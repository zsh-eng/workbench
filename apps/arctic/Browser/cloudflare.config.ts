import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "arctic-web",
    compatibilityDate: "2026-09-19",
    workersDev: false,
    assets: {
      notFoundHandling: "single-page-application",
    },
    domains: ["arctic.zsheng.app"],
  },
});
