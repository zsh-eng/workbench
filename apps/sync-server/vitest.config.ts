import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import path from "node:path";
const app = import.meta.dirname;
export default defineConfig(async () => ({
  root: path.resolve(app, "../.."),
  plugins: [
    cloudflareTest({
      wrangler: { configPath: path.join(app, "wrangler.jsonc") },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(app, "migrations")),
        },
      },
    }),
  ],
  test: {
    include: ["apps/sync-server/test/**/*.test.ts"],
    setupFiles: [path.join(app, "test/setup.ts")],
  },
}));
