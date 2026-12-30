// Local, installable ESM distribution. The workspace itself uses TypeScript
// sources for HMR. Consumers need neither Bun patches nor a TypeScript loader.
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
const read = (file) => readFileSync(file, "utf8");
const {
  name,
  version,
  type,
  sideEffects,
  exports: source,
  dependencies,
} = JSON.parse(read(join(root, "package.json")));
const entries = {};
for (const [name, file] of Object.entries(source)) {
  if (file.endsWith(".css")) {
    copyFileSync(join(root, file), join(dist, file));
    entries[name] = file;
  } else {
    const stem = file.slice(0, -3);
    entries[name] = { types: stem + ".d.ts", import: stem + ".js" };
    for (const file of Object.values(entries[name])) read(join(dist, file));
  }
}
// The adapter and command parser are both MIT. Keep both notices even if
// upstream changes one of the license files in a future release.
const require = createRequire(import.meta.url);
const adapter = require.resolve("@replit/codemirror-vim");
const core = createRequire(adapter).resolve("@replit/codemirror-vim-core");
const notices = [adapter, core].map((file) => {
  const directory = file === adapter ? dirname(dirname(file)) : dirname(file);
  const { name, version } = JSON.parse(read(join(directory, "package.json")));
  if (name !== (file === adapter ? "@replit/codemirror-vim" : "@replit/codemirror-vim-core"))
    throw new Error("Vim package layout changed");
  return name + " " + version + "\n\n" + read(join(directory, "LICENSE"));
});
writeFileSync(join(dist, "THIRD-PARTY-NOTICES.txt"), notices.join("\n"));
copyFileSync(join(root, "README.md"), join(dist, "README.md"));

const files = readdirSync(dist).filter((f) => f.endsWith(".js") || f.endsWith(".ts"));
let patched = false;
for (const file of files) {
  const content = read(join(dist, file));
  if (/(?:from\s*|import\s*\(?\s*)["']@replit\//.test(content))
    throw new Error("Unbundled Vim import in " + file);
  if (file.endsWith(".js") && content.includes(".searchPreview")) patched = true;
}
if (!patched || !readFileSync(core, "utf8").includes(".searchPreview"))
  throw new Error("Missing Vim patch. Run bun install from the repository root.");
const peers = Object.fromEntries(
  Object.entries(dependencies).filter(([id]) => !id.startsWith("@replit/")),
);
const manifest = {
  name,
  version,
  private: true,
  type,
  sideEffects,
  types: entries["."].types,
  exports: entries,
  peerDependencies: peers,
};
writeFileSync(join(dist, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
execFileSync("bun", ["pm", "pack", "--filename", "workbench-markdown-editor-" + version + ".tgz"], {
  cwd: dist,
  stdio: "inherit",
});
