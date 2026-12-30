// Build a standalone, loopback-only Mac preview. Never copy personal data,
// an existing preview or development state into a distribution.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

const app = dirname(import.meta.dir);
const root = resolve(app, "../..");
const output = process.argv[2] && resolve(process.argv[2]);
if (!output || process.argv.length !== 3) throw Error("Choose a fresh output folder.");
if (existsSync(output)) throw Error("The output folder already exists.");
const source = join(app, "dist");
if (output.startsWith(source + sep)) throw Error("Choose an output folder outside dist.");
const build = Bun.spawn(["bun", "run", "build:papers"], {
  cwd: root,
  // This launcher always opens the device library, even from a shared-dev shell.
  env: { ...process.env, VITE_SHARED_API_URL: "", VITE_PAPERS_LOCAL: "mac" },
  stdout: "inherit",
  stderr: "inherit",
});
if ((await build.exited) !== 0) throw Error("Papers build failed.");

const preview = join(output, ".preview");
const site = join(preview, "site");
const manifest: Record<string, string> = {};
const create = (name: string) => mkdirSync(name, { mode: 0o700 });
const save = (name: string, data: string | Uint8Array, mode = 0o600) =>
  writeFileSync(name, data, { flag: "wx", mode });

function copy(folder: string) {
  for (const entry of readdirSync(join(source, folder), { withFileTypes: true })) {
    const name = join(folder, entry.name);
    const path = join(site, name);
    if (entry.isDirectory()) {
      create(path);
      copy(name);
    } else if (entry.isFile()) {
      const bytes = readFileSync(join(source, name));
      manifest[name] = createHash("sha256").update(bytes).digest("hex");
      save(path, bytes);
    } else throw Error("Unexpected file in the build directory.");
  }
}
create(output);
create(preview);
create(site);
copy("");
save(
  join(preview, "static.json"),
  JSON.stringify(manifest, Object.keys(manifest).sort(), 2) + "\n",
);
save(join(preview, "mac-pdf.ts"), readFileSync(join(import.meta.dir, "mac-pdf.ts")));
save(join(preview, "serve.ts"), readFileSync(join(import.meta.dir, "preview-mac.ts")));
save(
  join(output, "Open Papers.command"),
  [
    "#!/bin/zsh",
    "set -eu",
    'cd -- "${0:A:h}"',
    'export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"',
    "exec bun .preview/serve.ts",
    "",
    "",
  ].join("\n"),
  0o700,
);
console.log("Packaged", Object.keys(manifest).length, "app files in", output);
