// The API fixture uses Bun's native Mac file operations. Run against the
// same interpreter as the companion, even when Vitest runs under Node.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vite-plus/test";

for (const scenario of ["http", "race", "window", "dst"]) {
  it.runIf(process.platform === "darwin")(
    "Open Folder / " + scenario,
    () => {
      const result = spawnSync(
        "bun",
        [fileURLToPath(new URL("./folder-service-fixture.ts", import.meta.url)), scenario],
        { encoding: "utf8", timeout: 25_000 },
      );
      expect(result.status, result.stderr || String(result.error)).toBe(0);
      expect(result.stdout).toContain("passed " + scenario);
    },
    30_000,
  );
}
