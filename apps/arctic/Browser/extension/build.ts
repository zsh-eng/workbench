import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { api, web } from "./local-origins.ts";

const outdir = "dist-extension";
mkdirSync(outdir, { recursive: true });
copyFileSync("extension/icon.png", outdir + "/icon.png");
writeFileSync(
  outdir + "/manifest.json",
  readFileSync("extension/manifest.json", "utf8")
    .replaceAll("__ARCTIC_WEB__", web)
    .replaceAll("__ARCTIC_API__", api),
);
for (const file of ["store", "reader"])
  writeFileSync(
    outdir + "/" + file + ".html",
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Arctic</title><body><script src="${file === "store" ? "store" : "page"}.js"></script></body></html>`,
  );
const read = (path: string) => readFileSync(path, "utf8");
const style = [
  "node_modules/@workbench/elements/src/type.css",
  "node_modules/@workbench/elements/src/toast.css",
  "node_modules/@zsh-eng/text-highlighter/src/pen/pen.css",
  "src/styles.css",
  "src/calm.css",
  "src/share-passage.css",
  "src/typography/study.css",
  "src/typography/themes.css",
  "src/typography/article-notes.css",
  "src/typography/shelf.css",
  "extension/tools.css",
]
  .map(read)
  .join("\n")
  .replace(/@font-face\s*\{[^}]*\}/g, "");
const result = await Bun.build({
  entrypoints: [
    "extension/identity.ts",
    "extension/connect.tsx",
    "extension/worker.ts",
    "extension/page.tsx",
    "extension/store.ts",
  ],
  target: "browser",
  format: "iife",
  minify: true,
  outdir,
  define: {
    "process.env.NODE_ENV": '"production"',
    "import.meta.env.PROD": "false",
    "import.meta.env.VITE_ARCTIC_OVERLAY": '"true"',
    "import.meta.env.VITE_SHARED_API_URL": JSON.stringify(api),
    ARCTIC_WEB: JSON.stringify(web),
    ARCTIC_STYLE: JSON.stringify(style),
    ARCTIC_FONTS: JSON.stringify(
      ["Geist", "PaperMono"].map((name) => {
        const path = "node_modules/@workbench/elements/src/fonts/";
        const license = name === "Geist" ? "GEIST-OFL.txt" : "PAPER-MONO-OFL.txt";
        copyFileSync(path + license, outdir + "/" + license);
        return readFileSync(path + name + "-Variable.woff2").toString("base64");
      }),
    ),
  },
});
if (!result.success) throw new AggregateError(result.logs, "Extension build failed");
console.log("Load unpacked:", process.cwd() + "/" + outdir);
