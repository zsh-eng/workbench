import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "med-site",
    compatibilityDate: "2026-09-19",
    workersDev: false,
    domains: ["med.zsheng.app"],
  },
});
