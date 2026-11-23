import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        extends: "./vitest.config.client.ts",
        test: {
          name: "client",
          include: ["test/client/**/*.test.ts"],
        },
      },
    ],
  },
});
