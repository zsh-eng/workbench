import { parseArgs } from "node:util";

export const usage = [
  "bun run papers extract <paper.pdf> --public --out <article.md> [--metadata]",
  "bun run papers replay <paper.pdf> --layout <article.md.helium> --out <new.md>",
  "bun run papers scan <paper.pdf> --out <new-directory> [--width <points>]",
  "bun run papers extract <paper.pdf> --public --repair-ocr <directory> --out <article.md>",
  "bun run papers replay <paper.pdf> --repair-ocr <directory> --out <article.md>",
  "bun run papers prepare --zotero <directory> [--replacements <map.json>] [--papers <directory>] [--covers <labels.json>] --out <library.papers>",
  "bun run papers verify <library.papers>",
  "bun run papers expand <library.papers> --out <new-directory>",
].join("\n");

// A typo in the repair command must never fall back to sending a whole PDF.
const flags = new Map<string, string[]>([
  ["extract", ["out", "public", "metadata", "repair-ocr"]],
  ["scan", ["out", "width"]],
  ["replay", ["out", "repair-ocr", "layout"]],
  ["prepare", ["out", "zotero", "papers", "replacements", "covers"]],
  ["verify", []],
  ["expand", ["out"]],
]);

export function paperArgs(args: string[]) {
  const {
    values: v,
    positionals,
    tokens,
  } = parseArgs({
    args,
    tokens: true,
    allowPositionals: true,
    options: {
      public: { type: "boolean" },
      metadata: { type: "boolean" },
      layout: { type: "string" },
      "repair-ocr": { type: "string" },
      width: { type: "string" },
      zotero: { type: "string" },
      papers: { type: "string" },
      out: { type: "string" },
      replacements: { type: "string" },
      covers: { type: "string" },
    },
  });
  const [cmd, input] = positionals;
  const allowed = flags.get(cmd);
  if (
    !allowed ||
    positionals.length !== (cmd === "prepare" ? 1 : 2) ||
    positionals.some((part) => !part.trim())
  )
    throw Error(usage);
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (
      !allowed.includes(token.name) ||
      seen.has(token.name) ||
      (typeof token.value === "string" && !token.value.trim())
    )
      throw Error(usage);
    seen.add(token.name);
  }
  const folder = v["repair-ocr"];
  if (
    (cmd !== "verify" && !v.out) ||
    (folder && v.metadata) ||
    (cmd === "replay" && !!folder === !!v.layout) ||
    (cmd === "prepare" && !v.zotero && !v.papers) ||
    (v.replacements && !v.zotero)
  )
    throw Error(usage);
  if (cmd === "extract" && !v.public)
    throw Error(
      "Only use a clean public paper. --public confirms sending its pages to Google via your signed-in Antigravity subscription.",
    );
  return { cmd, input, v, folder };
}
