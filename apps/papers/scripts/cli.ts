import { readingFiles } from "./reading-files";
import { open, mkdir, link, unlink } from "node:fs/promises";
import { resolve, join } from "node:path";
import { paperArgs, usage } from "./options";
import { header, unpack } from "../src/archive";
import { references, sizeLabel, tables, type Catalog } from "../src/model";
import { verifyBlob } from "../src/files";
import { blank, importPapers, labelCovers, type ImportSet } from "./sources";
import { importZotero } from "./zotero";

function report(data: Catalog) {
  const files = references(data);
  const count = (f: (ed: Catalog["editions"][number]) => unknown) => data.editions.filter(f).length;
  console.log(
    JSON.stringify(
      {
        ...Object.fromEntries(tables.map((n) => [n, data[n].length])),
        pdf: count((e) => e.pdf),
        markdown: count((e) => e.markdown),
        html: count((e) => e.html),
        text: count((e) => e.text),
        replacements: count((e) => e.recovered),
        readingStates: count((e) => e.reader),
        supplements: data.editions.reduce((n, e) => n + (e.supplements?.length ?? 0), 0),
        missing: count((e) => e.missing),
        missingWithText: count((e) => e.missing && e.text),
        files: files.size,
        size: sizeLabel([...files.values()].reduce((n, f) => n + f.size, 0)),
      },
      null,
      2,
    ),
  );
}
async function check(set: ImportSet) {
  for (const ref of references(set.data).values()) await verifyBlob(ref, set.files.get(ref.id)!);
}
async function save(set: ImportSet, dest: string) {
  const manifest = await header(set.data);
  const path = resolve(dest);
  const temp = path + "." + crypto.randomUUID() + ".tmp";
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(await manifest.bytes());
      for (const ref of references(set.data).values()) {
        const blob = set.files.get(ref.id)!;
        await file.writeFile(await blob.bytes());
      }
      await file.sync();
    } finally {
      await file.close();
    }
    const loaded = await unpack(Bun.file(temp));
    await check(loaded);
    await link(temp, path);
    report(loaded.data);
    console.log("Verified " + path);
  } finally {
    await unlink(temp);
  }
}
async function expand(set: ImportSet, root: string) {
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, "files"), { mode: 0o700 });
  await mkdir(join(root, "papers"), { mode: 0o700 });
  const write = async (path: string, blob: Blob) => {
    const f = await open(join(root, path), "wx", 0o600);
    try {
      await f.writeFile(await blob.bytes());
    } finally {
      await f.close();
    }
  };
  const paths: Record<string, string> = {};
  for (const f of references(set.data).values()) {
    const ext =
      f.name.match(/\.(?:txt|md|markdown|pdf|html?|json|png|jpe?g|webp|avif|gif)$/i)?.[0] ??
      (f.type === "text/plain" ? ".txt" : f.type === "application/json" ? ".json" : ".bin");
    const name = "files/" + f.id.slice(6) + ext;
    await write(name, set.files.get(f.id)!);
    paths[f.id] = name;
  }
  const pages = await readingFiles(set, paths, write);
  await write("catalog.json", new Blob([JSON.stringify({ ...set.data, paths, pages }, null, 2)]));
}
async function main() {
  const { cmd, input, v, folder } = paperArgs(process.argv.slice(2));
  if (cmd === "scan" && input && v.out) {
    const { prepareScan } = await import("./scan");
    await prepareScan(input, v.out, v.width);
  } else if ((cmd === "extract" || cmd === "replay") && input && v.out) {
    const { extract } = await import("./extract");
    await extract(
      input,
      v.out,
      !!v.metadata,
      folder ? { folder, replay: cmd === "replay" } : v.layout ? { layout: v.layout } : undefined,
    );
  } else if (cmd === "prepare" && v.out && (v.zotero || v.papers)) {
    const set = blank();
    if (v.zotero) await importZotero(set, v.zotero, v.replacements);
    if (v.papers) await importPapers(set, v.papers);
    if (v.covers) labelCovers(set.data, await Bun.file(v.covers).json());
    await save(set, v.out);
  } else if ((cmd === "verify" || (cmd === "expand" && v.out)) && input) {
    const set = await unpack(Bun.file(input));
    if (set.legacy)
      console.warn(
        "Legacy backup. File checks are available but the index has no checksum. Re-export after reviewing the library.",
      );
    await check(set);
    report(set.data);
    if (cmd === "expand" && v.out) await expand(set, resolve(v.out));
  } else throw Error(usage);
}
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
