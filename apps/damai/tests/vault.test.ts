import "fake-indexeddb/auto";
import { it, expect, afterEach, describe, vi } from "vite-plus/test";
import { unzipSync } from "fflate";
import {
  changeText,
  mergeEntries,
  newNote,
  newAsset,
  renameEntry,
  sha,
  trashEntry,
  validateEntry,
  validPath,
} from "../src/vault/records";
import { Vault } from "../src/vault/store";
import { batches, importInto, zipVault, decodeNote, encodeNote } from "../src/vault/transfer";
import type { Entry } from "../src/vault/types";

const stores: Vault[] = [];
async function open(key: string = crypto.randomUUID()) {
  const vault = await Vault.open(key);
  stores.push(vault);
  return vault;
}
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  vi.unstubAllGlobals();
});
const seed = (n: number) => () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
function comparable({ snapshot, ...rest }: Entry) {
  void snapshot;
  return rest;
}

describe("Offline note histories", () => {
  it("merges concurrent first writes on a Unicode note once, independently of rename and trash", async () => {
    const original = newNote("文学/水.md", "中文🪷\nÉnergie", "A", 10);
    const [left, right] = await Promise.all([
      changeText(original, "Early\n" + original.text, "A", 20),
      changeText(original, original.text + "\nLate", "B", 19),
    ]);
    const moved = renameEntry(left, "文学/风.md", "A", 22);
    const trashed = trashEntry(right, true, "B", 23);
    const merged = await mergeEntries(trashed, moved);
    expect(merged.text).toBe("Early\n" + original.text + "\nLate");
    expect(merged.path).toBe("文学/风.md");
    expect(merged.deleted).toBe(true);
    expect(comparable(await mergeEntries(moved, trashed))).toEqual(comparable(merged));
    expect(await mergeEntries(merged, right)).toBe(merged);
    expect((await mergeEntries(merged, trashEntry(merged, false, "A", 21))).deleted).toBe(false);
    await expect(validateEntry({ ...merged, text: "bad" })).rejects.toThrow();
    await expect(validateEntry({ ...merged, snapshot: undefined })).rejects.toThrow();
  });

  it("replays delayed, duplicated and reordered operations over three disconnected replicas", async () => {
    for (let run = 0; run < 15; run++) {
      const random = seed(run + 8008);
      const start = newNote("Index.md", "There’s a door.\n第二行", "initial", 1);
      const devices = Array<Entry>(3).fill(start);
      const log = [start];
      for (let i = 0; i < 50; i++) {
        const n = Math.floor(random() * 3);
        const actor = "replica" + n,
          prior = devices[n],
          action = random(),
          stamp = 40 + Math.floor(random() * 50);
        const split = Array.from(prior.text);
        split.splice(
          Math.floor(random() * (split.length + 1)),
          random() < 0.25 ? 1 : 0,
          random() < 0.6 ? "🧭" : "m",
        );
        devices[n] =
          action < 0.48
            ? await changeText(prior, split.join(""), actor, stamp)
            : action < 0.6
              ? renameEntry(prior, "Moved/" + i + ".md", actor, stamp)
              : action < 0.72
                ? trashEntry(prior, !prior.deleted, actor, stamp)
                : await mergeEntries(prior, log[Math.floor(random() * log.length)]);
        log.push(devices[n]);
      }
      const copies: Entry[] = [];
      for (let current of devices) {
        const shuffled = log
          .map((row) => ({ row, order: random() }))
          .sort((a, b) => a.order - b.order);
        for (const { row } of shuffled)
          current = await mergeEntries(current, JSON.parse(JSON.stringify(row)));
        copies.push(await validateEntry(current));
      }
      for (const other of copies.slice(1)) expect(comparable(other)).toEqual(comparable(copies[0]));
    }
  }, 20_000);
});
describe("IndexedDB replica", () => {
  it("rejects a competing ancestor or descendant in a stale tab, while preserving remote copies", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const a = await open(),
      b = await open(a.key);
    const file = newNote("Résumé.md", "first", a.actor);
    const child = newNote("RE\u0301SUME\u0301.md/Field.md", "second", b.actor);
    await a.commit([file]);
    expect(b.live()).toHaveLength(0);
    await expect(b.commit([child])).rejects.toThrow(/file or folder/);
    expect(b.live()).toEqual([file]);
    const [deleted] = await a.commit([trashEntry(file, true, a.actor)]);
    await b.commit([child]);
    await expect(a.commit([trashEntry(deleted, false, a.actor)])).rejects.toThrow(/file or folder/);
    expect((await open(a.key)).live()).toEqual([child]);
    const remote = trashEntry(deleted, false, "remote");
    await a.commit([remote], { origin: "pull" });
    expect(a.live()).toHaveLength(2);
    await expect(zipVault(a)).rejects.toThrow(/share/);
    await a.commit([renameEntry(child, "Field.md", a.actor)]);
    expect(a.byPath(file.path)?.text).toBe("first");
    expect(a.byPath("Field.md")?.text).toBe("second");
    await expect(zipVault(a)).resolves.toBeInstanceOf(Blob);
  });

  it("serializes concurrent file and folder creation and rejects colliding batches atomically", async () => {
    const a = await open(),
      b = await open(a.key);
    const file = newNote("Parent.md", "first", a.actor);
    const child = newNote("Parent.md/Field.md", "second", b.actor);
    await expect(a.commit([child, file])).rejects.toThrow(/file or folder/);
    expect(await a.count()).toBe(0);
    const results = await Promise.allSettled([a.commit([file]), b.commit([child])]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await open(a.key)).live()).toHaveLength(1);
    expect(await a.count()).toBe(1);
  });
  it("retains unacknowledged work across a restart, stale acknowledgement and simultaneous tabs", async () => {
    const a = await open(),
      b = await open(a.key);
    const binding = await a.connect({ id: "local", label: "Test" }, "");
    const start = newNote("Field.md", "森\n", "A");
    await a.commit([start]);
    const pending = await b.queued(binding.generation);
    const [first, second] = await Promise.all([
      changeText(start, "Day\n" + start.text, "A"),
      changeText(start, start.text + "Night", "B"),
    ]);
    await Promise.all([a.commit([first]), b.commit([second])]);
    await b.acknowledge(binding.generation, pending);
    const c = await open(a.key);
    expect(c.entries.get(start.id)?.text).toBe("Day\n森\nNight");
    expect(await c.count()).toBe(1);
    expect((await c.history(start.id))[0].text).toBe("森\n");
    const prior = await c.queued(binding.generation);
    const reconnected = await a.connect({ id: "another", label: "Other" }, "", binding.generation);
    await expect(b.acknowledge(binding.generation, prior)).rejects.toThrow();
    expect(await c.queued(reconnected.generation)).toHaveLength(1);
  });
  it("advances a cursor only alongside complete rows and attachments", async () => {
    const a = await open(),
      binding = await a.connect({ id: "test", label: "Test" }, "");
    const file = newAsset(
      "data.bin",
      { size: 0, type: "application/octet-stream", digest: "d".repeat(64) },
      "A",
    );
    const note = newNote("note.md", "From B", "B");
    const position = { generation: binding.generation, before: 0, after: 2 };
    await expect(a.commit([note, file], { origin: "pull", position })).rejects.toThrow();
    expect((await a.binding())?.cursor).toBe(0);
    expect((await open(a.key)).live()).toEqual([]);
    await a.commit([note, file], {
      origin: "pull",
      position,
      files: new Map([[file.asset!.digest, new Blob()]]),
    });
    await expect(a.commit([note], { origin: "pull", position })).rejects.toThrow();
    expect((await a.binding())?.cursor).toBe(2);
    expect(await a.count()).toBe(0);
    expect((await a.object(file.asset!.digest))?.size).toBe(0);
  });
});
function picked(path: string, data: string | Uint8Array<ArrayBuffer>) {
  const file = new File([data], path.split("/").at(-1)!, { lastModified: Date.UTC(2026, 11, 22) });
  Object.defineProperty(file, "webkitRelativePath", { value: "Vault/" + path });
  return file;
}
describe("Portable vaults", () => {
  it("opens a picked document once the full selection is known, including repeat picks", async () => {
    const vault = await open();
    const file = new File(["Map"], "Map.pdf");
    const pick = (f: File) => importInto(vault, batches([f]), { parent: "Atlas" });
    const first = await pick(file);
    const id = vault.byPath("Atlas/Map.pdf")!.id;
    expect(first).toMatchObject({ imported: 1, first: id });
    expect(await pick(file)).toMatchObject({ imported: 0, same: 1, first: id });
    const conflict = await pick(new File(["Changed"], "Map.pdf"));
    expect(conflict.conflicts).toBe(1);
    expect(conflict.first).toBeUndefined();
    expect(
      (await importInto(vault, batches([picked("Sheet.pdf", "sheet")]))).first,
    ).toBeUndefined();
    async function* selection() {
      yield [file];
      yield [new File(["Coast"], "Coast.md")];
    }
    const mixed = await importInto(vault, selection());
    expect(mixed.first).toBe(vault.byPath("Coast.md")!.id);
  });

  it("reports file and folder conflicts in either order without dropping unrelated files", async () => {
    const vault = await open();
    await vault.commit([newNote("Taken.md", "keep", vault.actor)]);
    const result = await importInto(
      vault,
      batches([
        picked("taken.md/Child.md", "conflict"),
        picked("Map.md/Inside.md", "inside"),
        picked("MAP.md", "conflict"),
        picked("Sites.md", "sites"),
        picked("sites.md/a.md", "conflict"),
        picked("Map.md/Peer.md", "peer"),
        picked("node_modules/ignore.md", "skip"),
        picked("Tools/__pycache__/ignore.txt", "skip"),
        ...["build", "dist", "vendor", "target"].map((name) => picked(name + "/keep.md", name)),
      ]),
    );
    expect(result).toMatchObject({ imported: 7, conflicts: 3, skipped: 2, failed: 0 });
    expect(result.issues.map((i) => i.path)).toEqual(
      expect.arrayContaining([
        "taken.md/Child.md",
        "MAP.md",
        "sites.md/a.md",
        expect.stringMatching(/node_modules\/ignore.md$/),
        expect.stringMatching(/Tools\/__pycache__\/ignore.txt$/),
      ]),
    );
    expect(vault.byPath("Taken.md")?.text).toBe("keep");
    expect(() => newNote("node_modules/new.md", "", vault.actor)).toThrow();
    expect(() => newNote("Tools/__pycache__/new.md", "", vault.actor)).toThrow();
    const zip = unzipSync(new Uint8Array(await (await zipVault(vault)).arrayBuffer()));
    expect(Object.keys(zip)).toHaveLength(8);
    for (const name of ["build", "dist", "vendor", "target"])
      expect(new TextDecoder().decode(zip[name + "/keep.md"])).toBe(name);
  });

  it("retries an import racing another tab without storing orphan blobs or losing siblings", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const a = await open(),
      b = await open(a.key);
    await a.commit([newNote("Folder.md", "other", a.actor), newNote("Same.md", "same", a.actor)]);
    const blocked = picked("Folder.md/Image.bin", "blocked");
    const blockedDigest = await sha(await blocked.arrayBuffer());
    const ok = picked("Image.bin", "ok");
    const read = vi.spyOn(ok, "arrayBuffer");
    const result = await importInto(b, batches([blocked, picked("Same.md", "same"), ok]));
    expect(result).toMatchObject({ imported: 1, bytes: 2, same: 1, conflicts: 1, failed: 0 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(await b.has(blockedDigest)).toBe(false);
    expect(b.byPath("Image.bin")?.asset?.size).toBe(2);
    expect((await open(a.key)).live()).toHaveLength(3);
  });

  it("warns before writing an archive with non-restorable notes, retaining every byte", async () => {
    const vault = await open();
    const large = newNote("Large.md", "雨".repeat(2796203), vault.actor);
    const binary = newNote("Nul.md", "a\0b", vault.actor);
    const legacy = await validateEntry({
      ...newNote("Old.md", "recover", vault.actor),
      path: "node_modules/Old.md",
    });
    await vault.commit([large, binary, legacy], { origin: "pull" });
    const warn = vi.fn(),
      progress = vi.fn();
    const zip = await zipVault(vault, progress, undefined, warn);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.invocationCallOrder[0]).toBeLessThan(progress.mock.invocationCallOrder[0]);
    const message = warn.mock.calls[0][0];
    expect(message).toContain("Large.md (note over 8 MiB)");
    expect(message).toContain("Nul.md (contains null characters)");
    expect(message).toContain("node_modules/Old.md");
    const result = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    for (const file of [large, binary, legacy]) {
      const bytes = Uint8Array.from(result[file.path]);
      expect(await sha(bytes.buffer)).toBe(await sha(encodeNote(file).buffer));
    }
  });
  it("preserves UTF-8, BOM, mixed endings, original folder spelling and binary content", async () => {
    const bytes = new Uint8Array([0, 0xff, 0, 120, 42, 4]);
    const body = "\ufeff# 奏曲\r\nMorning\n\n[[Winter]]\r夜\n";
    const files = [
      picked("Sea /春.md", body),
      picked("Plates/折.png", bytes),
      picked("Winter.md", ""),
      picked(".obsidian/plugins/test.js", "ignored"),
      picked("../escape", "bad"),
    ];
    const a = await open();
    expect(await importInto(a, batches(files))).toMatchObject({
      imported: 3,
      failed: 1,
      skipped: 1,
    });
    expect(await importInto(a, batches(files))).toMatchObject({ imported: 0, same: 3 });
    expect(await importInto(a, batches([picked("WINTER.md", "changed")]))).toMatchObject({
      conflicts: 1,
    });
    const blob = await zipVault(a);
    const result = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(result).sort()).toEqual(["Plates/折.png", "Sea /春.md", "Winter.md"]);
    expect(result["Sea /春.md"]).toEqual(new TextEncoder().encode(body));
    expect(result["Winter.md"]).toHaveLength(0);
    expect(result["Plates/折.png"]).toEqual(bytes);
  });
  it("checks random round trips, unusual endings and invalid input", () => {
    const random = seed(19);
    for (let i = 0; i < 500; i++) {
      const text = Array.from(
        { length: 25 },
        () => ["a", "永", "🖋", "\r", "\n", "\r\n", " ", "\ufeff"][Math.floor(random() * 8)],
      ).join("");
      const bytes = new TextEncoder().encode(text);
      expect(encodeNote(decodeNote("file.md", bytes.buffer, "test", 0))).toEqual(bytes);
    }
    for (const path of [
      "",
      ".",
      "a/.. /b",
      "d:/file",
      "/.hidden",
      "./a",
      "../notes.md",
      "a/ /b",
      "z\\y",
      "../.ssh/x",
      "Notes/.config/plug.js",
    ])
      expect(() => validPath(path)).toThrow();
  });
});
