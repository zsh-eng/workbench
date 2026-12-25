import { test, expect } from "vite-plus/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const require = createRequire(import.meta.url);
const lint = (config: string, file: string) =>
  run("bun", ["run", "vp", "lint", "--config", config, file]);

test("Oxlint executes the actual StyleX validation plugin", async () => {
  const dir = await mkdtemp(join(tmpdir(), "med-stylex-"));
  try {
    const config = join(dir, "lint.json");
    await writeFile(
      config,
      JSON.stringify({
        jsPlugins: [
          {
            name: "stylex",
            specifier: require.resolve("@stylexjs/eslint-plugin"),
          },
        ],
        rules: { "stylex/valid-styles": "error" },
      }),
    );
    const file = join(dir, "fixture.ts");
    await writeFile(
      file,
      "import * as stylex from '@stylexjs/stylex'; export const styles = stylex.create({root:{color:'red'}});",
    );
    await expect(lint(config, file)).resolves.toBeDefined();
    await writeFile(
      file,
      "import * as stylex from '@stylexjs/stylex'; export const styles = stylex.create({root:{unknownProperty:2}});",
    );
    const result = await lint(config, file).catch((error) => error);
    expect(result.code).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain("stylex(valid-styles)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
