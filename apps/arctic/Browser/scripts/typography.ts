// Generate a private, disconnected web preview from specific mirror copies.
// Only this script reads the mirror. Never put its output in public/ or dist/.
import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { build } from "vite-plus";

const shelf = process.argv[2] === "--shelf";
const ids = process.argv.slice(shelf ? 3 : 2);
if (!ids.length || ids.some((id) => !/^[a-f0-9]{8,64}$/.test(id)))
  throw new Error("Supply article ID prefixes (8+ hex digits)");
const backup =
  process.env.ARCTIC_BACKUP_DIR ??
  join(homedir(), "Library/Application Support/Workbench Backup");
const db = new Database(join(backup, "mirror.sqlite"), { readonly: true });
const query = db.query<
  {
    id: string;
    title: string;
    url: string;
    byline: string | null;
    sha256: string;
    words: number;
    names: string | null;
  },
  [string]
>(`
  SELECT substr(a.key,9) id, json_extract(a.value,'$.title') title,
    json_extract(a.value,'$.url') url, json_extract(c.value,'$.byline') byline, f.sha256,
    json_extract(c.value,'$.words') words, json_extract(t.value,'$.names') names
  FROM records a JOIN records c ON c.key='content/'||substr(a.key,9)
    AND c.namespace='arctic-content' AND c.is_deleted=0
  JOIN files f ON f.id=json_extract(c.value,'$.file') AND f.namespace='arctic-content' AND f.active=1
  LEFT JOIN records t ON t.key='tags/'||substr(a.key,9) AND t.namespace='arctic' AND t.is_deleted=0
  WHERE a.namespace='arctic' AND a.key LIKE 'article/'||?||'%' AND a.is_deleted=0
`);
const checkpoint = db.query<{ value: string }, [string]>(`
  SELECT value FROM records WHERE namespace='arctic-reading' AND is_deleted=0
    AND key LIKE 'session/position/'||?||'/%'
  ORDER BY json_extract(value,'$.savedAt') DESC LIMIT 1
`);
const samples = [];
for (const prefix of new Set(ids)) {
  const rows = query.all(prefix);
  if (rows.length !== 1)
    throw new Error("Expected one local copy for " + prefix);
  const { sha256, names, ...metadata } = rows[0]!;
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid object name");
  const html = await Bun.file(join(backup, "objects", sha256)).text();
  const place = shelf && checkpoint.get(metadata.id);
  samples.push({
    ...metadata,
    tags: shelf && names ? JSON.parse(names) : [],
    html,
    place: place ? JSON.parse(place.value) : undefined,
  });
}
db.close();

const result = await build({
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: "src/typography/preview.tsx",
      name: "ArcticPreview",
      formats: ["iife"],
    },
  },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((r) =>
  "output" in r ? r.output : [],
);
const script = files.find((f) => f.type === "chunk");
const css = files.find(
  (f) => f.type === "asset" && f.fileName.endsWith(".css"),
);
if (!script || !css || css.type !== "asset")
  throw new Error("Missing preview assets");
const dir = resolve("../../../arctic-study.local");
await mkdir(dir, { recursive: true, mode: 0o700 });
const output = join(dir, shelf ? "library.html" : "index.html");
await writeFile(
  output,
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>Arctic · ${shelf ? "Library" : "Reading study"}</title><style>${css.source}</style></head>
<body><div id="root" ${shelf ? "data-shelf" : ""}></div>
<script id="samples" type="application/json">${JSON.stringify(samples).replaceAll("<", "\\u003c")}</script>
<script>${script.code.replace(/<\/script/gi, "<\\/script")}</script></body></html>`,
  { mode: 0o600 },
);
console.log(output);
