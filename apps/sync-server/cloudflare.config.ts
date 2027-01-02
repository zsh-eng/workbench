import { bindings, defineConfig, exports, triggers } from "cf/config";

export const production = defineConfig({
  worker: {
    name: "workbench-sync",
    compatibilityDate: "2026-04-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/index.ts",
    workersDev: false,
    domains: ["api.zsheng.app"],
    triggers: [
      triggers.scheduled({
        schedule: "17 3 * * *",
      }),
    ],
    env: {
      BETTER_AUTH_SECRET: bindings.secret(),
      // Dedicated Arctic data routes only. Keep this out of APP_ORIGINS.
      ARCTIC_EXTENSION_ORIGIN: bindings.text(
        "chrome-extension://bfhofogkolapehilkaleklhlgbfnmejg",
      ),
      BASE_URL: bindings.text("https://api.zsheng.app"),
      APP_ORIGINS: bindings.text(
        "https://reader.zsheng.app,https://spaced2.zsheng.app,https://arctic.zsheng.app",
      ),
      DATABASE: bindings.d1({
        name: "workbench-sync",
        id: "e82aa3f9-1ac9-410b-a8a7-a2edba92d49a",
      }),
      FILES: bindings.r2({
        name: "workbench-sync",
      }),
      SYNC_NOTIFIER: bindings.durableObject({
        worker: "workbench-sync",
        exportName: "SyncNotifier",
      }),
      WRITE_RATE: bindings.rateLimit({
        namespace: "7135891",
        simple: {
          limit: 120,
          period: 60,
        },
      }),
    },
    exports: {
      SyncNotifier: exports.durableObject({
        storage: "sqlite",
      }),
    },
  },
});

// The lab and local dev server use their own Wrangler configs and local state.
export default defineConfig(({ mode }) => {
  // Keep the existing release independent. Opting in requires explicit
  // origin and user allowlists and provisions the vault class separately.
  if (mode === "release-damai") {
    return {
      worker: {
        ...production.worker,
        env: {
          ...production.worker.env,
          DAMAI_ORIGINS: bindings.secret(),
          DAMAI_USERS: bindings.secret(),
          DAMAI_VAULTS: bindings.durableObject({
            worker: "workbench-sync",
            exportName: "DamaiVault",
          }),
        },
        exports: {
          ...production.worker.exports,
          DamaiVault: exports.durableObject({ storage: "sqlite" }),
        },
      },
    };
  }
  if (mode !== "release")
    throw new Error("Use bun run dev locally or bun run build for a release dry run.");
  return production;
});
