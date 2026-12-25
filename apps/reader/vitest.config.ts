import { defineConfig } from "vite-plus";
import path from "path";

export default defineConfig({
  resolve: {
    // One React for workspace packages with a React peer (see vite.config.ts).
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@server": path.resolve(__dirname, "./server"),
    },
  },
  test: {
    name: "client",
    include: ["test/client/**/*.test.ts"],
    environment: "happy-dom",
    setupFiles: ["./test/setup/indexeddb.ts"],
  },
});
