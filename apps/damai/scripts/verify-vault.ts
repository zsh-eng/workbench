// Run with the pinned Node release via bun run heavy node apps/damai/scripts/verify-vault.ts.
// DAMAI_VERIFY_FOLDER must point to an isolated copy. Optional DAMAI_VERIFY_MANIFEST
// supplies [relativePath, byteLength, modifiedTime, lowercaseSha256] rows.
// Only aggregate results leave the browser. No server, traces, screenshots or downloads.
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser } from "@playwright/test";

type Expected = [string, number, number, string];
type Harness = typeof import("../src/vault/transfer") &
  typeof import("../src/vault/store") &
  typeof import("../src/vault/records") &
  typeof import("../src/search") &
  typeof import("../src/search/text");

async function source(folder: string, manifest?: string) {
  const files: Expected[] = [];
  async function inspect(sub: string) {
    for (const child of readdirSync(join(folder, sub), { withFileTypes: true })) {
      const path = sub ? sub + "/" + child.name : child.name;
      if (child.isDirectory()) await inspect(path);
      else if (!child.isFile()) throw Error();
      else if (!manifest) {
        const file = join(folder, path);
        const stat = lstatSync(file);
        const sha = createHash("sha256");
        for await (const block of createReadStream(file)) sha.update(block);
        files.push([path, stat.size, stat.mtimeMs, sha.digest("hex")]);
      }
    }
  }
  if (!lstatSync(folder).isDirectory()) throw Error();
  await inspect("");
  const rows = manifest ? (JSON.parse(readFileSync(manifest, "utf8")) as Expected[]) : files;
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.some(
      (row) =>
        !Array.isArray(row) ||
        typeof row[0] !== "string" ||
        !Number.isSafeInteger(row[1]) ||
        !/^[0-9a-f]{64}$/.test(row[3]),
    ) ||
    new Set(rows.map((row) => row[0])).size !== rows.length
  )
    throw Error();
  return rows;
}

// This function runs in the offline browser, after reloading without the FileList.
// Check the actual ZIP bytes independently of fflate, including both path headers.
async function verify(expected: Expected[]) {
  const h = (window as unknown as { audit: Harness }).audit;
  const now = () => performance.now();
  const elapsed = (start: number) => Math.round(now() - start);
  const start = now();
  const vault = await h.Vault.open("check");
  const live = vault.live();
  const reopenMs = elapsed(start);
  const notes = live.filter((e) => e.kind === "note");
  const assets = live.filter((e) => e.kind === "asset");
  let invalid = 0;
  for (const entry of live)
    try {
      await h.validateEntry(entry);
    } catch {
      invalid++;
    }
  const reopened = {
    reopenMs,
    notes: notes.length,
    assets: assets.length,
    pending: await vault.count(),
    invalid,
    uniqueAssets: new Set(assets.map((e) => e.asset?.digest)).size,
    encoded: notes.filter((e) => !!e.encoding).length,
    mixed: notes.filter((e) => !!e.encoding?.endings).length,
    spacedParents: live.filter((e) => e.path.includes(" /")).length,
  };

  const t = now(),
    index = new h.VaultIndex();
  index.replace(live);
  const search = { indexMs: elapsed(t), queries: 0, disagreements: 0, p50Ms: 0, p95Ms: 0 };
  const flat = notes.map((e) => [e.id, h.fold(e.text)] as const);
  const times: number[] = [];
  for (let i = 0; i < notes.length; i += Math.max(1, Math.ceil(notes.length / 100))) {
    const phrase = notes[i]!.text.slice(0, 120)
      .split('"')
      .sort((a, b) => b.length - a.length)[0]!
      .slice(0, 22)
      .trim();
    const folded = h.fold(phrase).trim();
    if (!folded || !phrase.isWellFormed()) continue;
    const begin = now();
    const hits = index.search('body:"' + phrase + '"');
    times.push(now() - begin);
    const all = new Set(flat.filter((row) => row[1].includes(folded)).map((row) => row[0]));
    if (hits.length !== Math.min(all.size, 40) || hits.some((hit) => !all.has(hit.id)))
      search.disagreements++;
  }
  times.sort((a, b) => a - b);
  search.queries = times.length;
  search.p50Ms = Number((times[Math.floor(times.length * 0.5)] ?? 0).toFixed(2));
  search.p95Ms = Number((times[Math.floor(times.length * 0.95)] ?? 0).toFixed(2));

  const links = {
    wiki: 0,
    markdown: 0,
    embeds: 0,
    resolved: 0,
    missing: 0,
    ambiguous: 0,
    outside: 0,
    invalidSpans: 0,
    backlinks: 0,
    reverseErrors: 0,
    outgoingMs: 0,
    reverseMs: 0,
  };
  const incoming = new Map<string, Set<string>>();
  const graphStart = now();
  for (const row of live)
    for (const edge of index.outgoing(row.id)) {
      links[edge.syntax]++;
      if (edge.embed) links.embeds++;
      if (edge.from < 0 || edge.to <= edge.from || edge.to > row.text.length) links.invalidSpans++;
      if (edge.targetId) {
        links.resolved++;
        const set = incoming.get(edge.targetId) ?? new Set<string>();
        set.add(edge.sourceId + ":" + edge.from);
        incoming.set(edge.targetId, set);
      } else if (edge.reason === "missing") links.missing++;
      else if (edge.reason === "ambiguous") links.ambiguous++;
      else links.outside++;
    }
  links.outgoingMs = elapsed(graphStart);
  const reverseStart = now();
  for (const [target, set] of incoming) {
    for (const edge of index.backlinks(target)) {
      links.backlinks++;
      if (!set.delete(edge.sourceId + ":" + edge.from)) links.reverseErrors++;
    }
    links.reverseErrors += set.size;
  }
  links.reverseMs = elapsed(reverseStart);

  const zipStart = now();
  const zip = await h.zipVault(vault);
  vault.close();
  const archive = {
    bytes: zip.size,
    creationMs: elapsed(zipStart),
    entries: 0,
    checked: 0,
    bytesChecked: 0,
    missing: 0,
    unexpected: 0,
    wrongSize: 0,
    wrongHash: 0,
    wrongCRC: 0,
    verificationMs: 0,
  };
  const verifyStart = now();
  const manifest = new Map(expected.map((e) => [e[0], e]));
  const end = new DataView(await zip.slice(-22).arrayBuffer());
  if (end.getUint32(0, true) !== 0x06054b50) throw Error();
  const count = end.getUint16(10, true),
    size = end.getUint32(12, true),
    offset = end.getUint32(16, true);
  if (offset + size + 22 !== zip.size) throw Error();
  const dir = new DataView(await zip.slice(offset, offset + size).arrayBuffer());
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const files: { name: string; bytes: number; crc: number; start: number; flags: number }[] = [];
  for (let k = 0, p = 0; k < count; k++) {
    if (
      dir.getUint32(p, true) !== 0x02014b50 ||
      dir.getUint16(p + 10, true) !== 0 ||
      dir.getUint32(p + 20, true) !== dir.getUint32(p + 24, true)
    )
      throw Error();
    const length = dir.getUint16(p + 28, true);
    const name = decoder.decode(new Uint8Array(dir.buffer, p + 46, length));
    files.push({
      name,
      bytes: dir.getUint32(p + 24, true),
      crc: dir.getUint32(p + 16, true),
      start: dir.getUint32(p + 42, true),
      flags: dir.getUint16(p + 8, true),
    });
    p += 46 + length + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  archive.entries = files.length;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  for (let i = 0; i < files.length; i++) {
    const { name, bytes, crc, start, flags } = files[i]!;
    const data = new DataView(await zip.slice(start, files[i + 1]?.start ?? offset).arrayBuffer());
    const length = data.getUint16(26, true),
      begin = 30 + length + data.getUint16(28, true);
    if (
      data.getUint32(0, true) !== 0x04034b50 ||
      data.getUint16(8, true) !== 0 ||
      decoder.decode(new Uint8Array(data.buffer, 30, length)) !== name
    )
      throw Error();
    const block = new Uint8Array(data.buffer, begin, bytes);
    const p = begin + bytes;
    if (
      flags & 8 &&
      (data.getUint32(p, true) !== 0x08074b50 ||
        data.getUint32(p + 4, true) !== crc ||
        data.getUint32(p + 8, true) !== bytes ||
        data.getUint32(p + 12, true) !== bytes)
    )
      throw Error();
    let sum = 0xffffffff;
    for (const b of block) sum = (sum >>> 8) ^ table[(sum ^ b) & 255]!;
    if ((sum ^ 0xffffffff) >>> 0 !== crc) archive.wrongCRC++;
    const reference = manifest.get(name);
    if (!reference) {
      archive.unexpected++;
      continue;
    }
    manifest.delete(name);
    if (bytes !== reference[1]) archive.wrongSize++;
    const digest = await crypto.subtle.digest("SHA-256", block);
    if (
      Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("") !==
      reference[3]
    )
      archive.wrongHash++;
    archive.checked++;
    archive.bytesChecked += bytes;
  }
  archive.missing = manifest.size;
  archive.verificationMs = elapsed(verifyStart);
  return { reopened, search, links, archive };
}

let stage = "input",
  browser: Browser | undefined;
try {
  process.umask(0o077);
  const { DAMAI_VERIFY_FOLDER: folder, DAMAI_VERIFY_MANIFEST: manifest } = process.env;
  for (const env of [
    "DEBUG",
    "PWDEBUG",
    "NODE_DEBUG",
    "DAMAI_VERIFY_FOLDER",
    "DAMAI_VERIFY_MANIFEST",
  ])
    delete process.env[env];
  if (!folder) throw Error();
  const path = resolve(folder);
  const expected = await source(path, manifest);
  const root = fileURLToPath(new URL("../", import.meta.url));
  stage = "in-memory build";
  const { build } = await import("vite");
  const entry = join(root, "src/inMemoryVerification.ts");
  const built = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "silent",
    envFile: false,
    plugins: [
      {
        name: "in-memory-verification",
        resolveId(id) {
          return id === entry ? entry : null;
        },
        load(id) {
          return id === entry
            ? 'import {Vault} from "./vault/store";import {importInto,batches,zipVault} from "./vault/transfer";' +
                'import {VaultIndex} from "./search";import {fold} from "./search/text";import {validateEntry} from "./vault/records";' +
                "window.audit={Vault,importInto,batches,zipVault,VaultIndex,fold,validateEntry};"
            : null;
        },
      },
    ],
    build: {
      write: false,
      target: "es2023",
      modulePreload: false,
      reportCompressedSize: false,
      rollupOptions: { input: entry },
    },
  });
  const out = Array.isArray(built) ? built[0] : built;
  if (!out || !("output" in out)) throw Error();
  const bundle = out.output;
  const assets = new Map(
    bundle.map((o) => ["/" + o.fileName, o.type === "chunk" ? o.code : o.source]),
  );
  const main = bundle.find((o) => o.type === "chunk" && o.isEntry)!.fileName;
  const origin = "http://127.0.0.1:51899";
  const html =
    '<input type="file" multiple webkitdirectory id="pick"><script type="module" src="/' +
    main +
    '"></script>';
  stage = "browser";
  const { chromium } = await import("@playwright/test");
  browser = await chromium.launch({
    headless: true,
    args: ["--disable-background-networking", "--disable-component-update"],
  });
  const context = await browser.newContext({
    serviceWorkers: "block",
    offline: true,
    acceptDownloads: false,
  });
  let blockedRequests = 0,
    pageErrors = 0;
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === "/")
      return route.fulfill({ body: html, contentType: "text/html" });
    const value = assets.get(url.pathname);
    if (url.origin === origin && value !== undefined)
      return route.fulfill({
        body: typeof value === "string" ? value : Buffer.from(value),
        contentType: url.pathname.endsWith(".wasm") ? "application/wasm" : "text/javascript",
      });
    blockedRequests++;
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", () => pageErrors++);
  await page.goto(origin);
  await page.waitForFunction(() => "audit" in window);
  stage = "selection";
  const selectedAt = performance.now();
  await page.locator("#pick").setInputFiles(realpathSync(path), { timeout: 120000 });
  const selectionMs = Math.round(performance.now() - selectedAt);
  stage = "import";
  const imported = await page.evaluate(async () => {
    const h = (window as unknown as { audit: Harness }).audit;
    const files = document.querySelector<HTMLInputElement>("#pick")!.files!;
    const vault = await h.Vault.open("check");
    const start = performance.now();
    let firstMs: number | undefined,
      groups = 0;
    const { imported, same, skipped, conflicts, failed, bytes } = await h.importInto(
      vault,
      h.batches(files),
      {
        onProgress: () => {
          groups++;
          firstMs ??= Math.round(performance.now() - start);
        },
      },
    );
    vault.close();
    return {
      selected: files.length,
      imported,
      same,
      skipped,
      conflicts,
      failed,
      bytes,
      groups,
      firstMs,
      ms: Math.round(performance.now() - start),
    };
  });
  stage = "offline reopen and ZIP verification";
  await page.reload();
  await page.waitForFunction(() => "audit" in window);
  const result = await page.evaluate(verify, expected);
  const { archive, links, reopened, search } = result;
  const ok =
    imported.imported === expected.length &&
    imported.selected === expected.length &&
    reopened.pending === expected.length &&
    !reopened.invalid &&
    archive.checked === expected.length &&
    !archive.wrongCRC &&
    !archive.wrongHash &&
    !archive.wrongSize &&
    !archive.missing &&
    !archive.unexpected &&
    !links.reverseErrors &&
    !links.invalidSpans &&
    !search.disagreements &&
    !pageErrors &&
    !blockedRequests;
  console.log(
    JSON.stringify({ ok, selectionMs, imported, ...result, pageErrors, blockedRequests }),
  );
  if (!ok) process.exitCode = 1;
} catch {
  console.error(JSON.stringify({ ok: false, stage }));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
}
