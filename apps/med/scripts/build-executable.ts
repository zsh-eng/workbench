import { gzipSync } from "node:zlib";
import { gzipCandidate } from "../src/host/static-assets";
import { mkdtemp, readdir, writeFile, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, relative } from "node:path";
const root = resolve(import.meta.dir, "..");
const output = resolve(process.argv[2] ?? join(root, "dist", "med"));
const temporary = await mkdtemp(join(tmpdir(), "med-build-"));
try {
  const web = join(root, "dist", "web");
  const files = (await readdir(web, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile() && !e.name.endsWith(".map"))
    .map((e) => join(e.parentPath, e.name));
  // Embed a single representation. Browsers get the compressed bytes
  // directly, and an identity client can still request the original.
  const imports: string[] = [];
  const map: string[] = [];
  for (const [i, file] of files.entries()) {
    const path = "/" + relative(web, file).split("\\").join("/");
    let source = file;
    let value = `asset${i}`;
    const size = Bun.file(file).size;
    if (gzipCandidate(path, size)) {
      const gzip = gzipSync(await readFile(file), { level: 7 });
      if (gzip.length < size) {
        source = join(temporary, `asset${i}.gz`);
        await writeFile(source, gzip);
        value = `[asset${i},${size}]`;
      }
    }
    imports.push(`import asset${i} from ${JSON.stringify(source)} with {type:"file"};`);
    map.push(`${JSON.stringify(path)}:${value}`);
  }
  const entry = join(temporary, "entry.ts");
  await writeFile(
    entry,
    `${imports.join("\n")}\nconst assets:Record<string,string | [string,number]>={${map.join(",")}};\n(globalThis as any).__medAssets=async(path:string)=>{
  const entry=assets[path];
  if (!entry) return;
  if (typeof entry==="string") return Bun.file(entry).bytes();
  return {gzip:await Bun.file(entry[0]).bytes(),size:entry[1]};
};\nif(process.argv[2]==="__hold")await import(${JSON.stringify(join(root, "src", "host", "holder.ts"))});\nelse if(process.argv[2]==="__pi")await import(${JSON.stringify(join(root, "src", "host", "pi-acp.ts"))});\nelse await import(${JSON.stringify(join(root, "src", "cli", "index.ts"))});\n`,
  );
  await mkdir(resolve(output, ".."), { recursive: true });
  // Bun preserves the relative paths of multiple entry points. Keep the
  // worker beside the CLI so its import.meta.url resolves inside the binary.
  const worker = join(temporary, "usage-worker.ts");
  await writeFile(
    worker,
    `import ${JSON.stringify(join(root, "src", "host", "usage-worker.ts"))};`,
  );
  const build = await Bun.build({
    entrypoints: [entry, worker],
    compile: { outfile: output },
    target: "bun",
  });
  if (!build.success) throw new Error(build.logs.map((log) => log.message).join("\n"));
  console.log(`Built ${output} with ${files.length} web assets and embedded CLI documentation.`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
