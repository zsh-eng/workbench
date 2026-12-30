// Stage a previously built Damai PWA and the optional local hub. Only app
// artifacts go into the package. Neither entry point needs a checkout.
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { regular, webBuild } from "./web-build";
import { basename, dirname, join, resolve, sep } from "node:path";

process.umask(0o077);
if (process.argv.length !== 3 || !process.argv[2]?.trim())
  throw Error("Choose a fresh output folder. See apps/damai/PREVIEW.md.");
const app = dirname(import.meta.dir);
const source = join(app, "dist");
const destination = resolve(process.argv[2]);
const output = join(realpathSync(dirname(destination)), basename(destination));
if (existsSync(output)) throw Error("The output folder already exists.");
const files = webBuild(source);
if (output.startsWith(realpathSync(source) + sep)) throw Error("Use a folder outside dist.");

const manifest: Record<string, string> = {};
for (const [name, data] of files) manifest[name] = Bun.SHA256.hash(data, "hex");

// Loro's nodejs runtime resolves its own WASM and snippets relative to
// __dirname. Inlining the loader would bake the build machine's path into it.
const built = await Bun.build({
  entrypoints: [join(import.meta.dir, "cli.ts")],
  target: "bun",
  external: ["loro-crdt"],
  // Force the server-side loader even if the caller's shell exports SSR="".
  define: { "import.meta.env": JSON.stringify({ SSR: true }) },
  minify: true,
});
if (!built.success || built.outputs.length !== 1) throw Error("Could not bundle the hub.");
const cli = await built.outputs[0].text();
const loroRoot = dirname(Bun.resolveSync("loro-crdt/package.json", app));
const runtime = [
  "package.json",
  "LICENSE",
  "nodejs/index.js",
  "nodejs/loro_wasm.js",
  "nodejs/loro_wasm_bg.wasm",
];
for (const name of readdirSync(join(loroRoot, "nodejs/snippets"), {
  recursive: true,
  encoding: "utf8",
})) {
  if (/^[\w-]+\/inline\d+\.js$/.test(name)) runtime.push("nodejs/snippets/" + name);
}

const preview = join(output, ".damai");
const save = (path: string, data: string | Uint8Array, mode = 0o600) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, data, { flag: "wx", mode });
};
mkdirSync(output, { mode: 0o700 });
for (const [name, data] of files) save(join(preview, "dist", name), data);
save(join(preview, "static.json"), JSON.stringify(manifest, null, 2) + "\n");
save(join(preview, "preview.ts"), regular(join(import.meta.dir, "preview-mac.ts")));
save(join(preview, "bin/cli.mjs"), cli);
for (const name of runtime)
  save(join(preview, "node_modules/loro-crdt", name), regular(join(loroRoot, name)));
save(join(output, "PREVIEW.md"), regular(join(app, "PREVIEW.md")));

function launcher(name: string, command: string) {
  save(
    join(output, name),
    [
      "#!/bin/zsh -f",
      "set -eu",
      'export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"',
      'command -v bun >/dev/null || { echo "Damai requires Bun. See PREVIEW.md." >&2; exit 1; }',
      'exec bun --no-install --no-env-file "${0:A:h}/.damai/' + command + '" "$@"',
      "",
    ].join("\n"),
    0o700,
  );
}
launcher("Open Damai.command", "preview.ts");
launcher("damai", "bin/cli.mjs");
console.log("Packaged Damai with", files.size, "web files and the local CLI in", output);
