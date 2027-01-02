import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pdfAssetPaths } from "@workbench/pdf-runtime/build";

export function regular(path: string) {
  if (!lstatSync(path).isFile()) throw Error("Unexpected file in the package inputs.");
  return readFileSync(path);
}

// Both the Mac preview and native builds package only the bytes checked here.
export function webBuild(source: string) {
  if (!lstatSync(source, { throwIfNoEntry: false })?.isDirectory())
    throw Error("Build the web app first with bun run heavy bun run build:damai.");
  const app = dirname(import.meta.dir);
  const files = new Map<string, Uint8Array>();
  const pdf = pdfAssetPaths(dirname(Bun.resolveSync("pdfjs-dist/package.json", app)));
  // Only flat, hashed application assets and the exact trusted PDF.js tree.
  // Reject unexpected folders and links before traversing any build contents.
  const folders = new Set(["assets", "pdfjs", ...Array.from(pdf.keys(), (name) => dirname(name))]);
  function collect(folder = ""): string[] {
    return readdirSync(join(source, folder), { withFileTypes: true }).flatMap((entry) => {
      const name = folder ? folder + "/" + entry.name : entry.name;
      if (entry.isFile()) return [name];
      if (entry.isDirectory() && folders.has(name)) return collect(name);
      throw Error("Unexpected web build entry: " + name);
    });
  }
  const names = collect();
  for (const name of names.sort((a, b) => a.localeCompare(b, "en"))) {
    // Hosting metadata is not an app resource.
    if (name === "_headers") continue;
    if (
      !pdf.has(name) &&
      !/^(eb-garamond|inter|material-symbols|oxfmt)-LICENSE\.txt$/.test(name) &&
      !/^(index\.html|manifest\.webmanifest|sw\.js|workbox-[\w-]+\.js|icon(?:-(?:180|192|512|maskable)\.png|\.svg))$/.test(
        name,
      ) &&
      !/^assets\/[\w.-]+-[\w-]{8,}\.(js|mjs|css|woff2?|ttf|wasm|png|svg)$/.test(name)
    )
      throw Error("Unexpected web build artifact: " + name);
    const path = join(source, name);
    if (lstatSync(path).nlink !== 1) throw Error("Unexpected hard link in the build directory.");
    const data = regular(path);
    const reference = pdf.get(name);
    if (reference && !data.equals(regular(reference))) throw Error("Changed PDF resource: " + name);
    files.set(name, data);
  }
  if (
    !files.has("index.html") ||
    !files.has("manifest.webmanifest") ||
    !files.has("sw.js") ||
    !files.has("icon-maskable.png") ||
    !["inter", "eb-garamond", "material-symbols", "oxfmt"].every((f) =>
      files.has(f + "-LICENSE.txt"),
    ) ||
    !Array.from(pdf.keys()).every((name) => files.has(name)) ||
    !["loro_wasm_bg", "oxfmt"].every((module) =>
      names.some((name) => name.startsWith("assets/" + module + "-") && name.endsWith(".wasm")),
    )
  )
    throw Error("Expected the complete Damai production build.");
  return files;
}

// prepare.py supplies a fresh staging directory. Native origins use bundled
// files directly, so never give them a service worker from the web build.
if (import.meta.main) {
  const [source, output] = process.argv.slice(2);
  if (!source || !output) throw Error("Expected a web build and a fresh staging directory.");
  const files = webBuild(source);
  mkdirSync(output);
  for (const [name, data] of files) {
    if (name === "sw.js" || /^workbox-.*\.js$/.test(basename(name))) continue;
    const path = join(output, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { flag: "wx" });
  }
}
