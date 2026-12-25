/// <reference types="bun" />
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../src/store";
import { newAiId, operation, planChangeSet, readSpaced } from "../src/spaced-apply";
import { readMirror } from "../src/queries";

const origin = "https://api.zsheng.app";
const cli = join(import.meta.dir, "../src/cli.ts");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "wb-study-"));
  dirs.push(dir);
  const store = new Store(dir);
  store.bindIdentity(origin, "local");
  function seed(ns: string, rows: [string, unknown][]) {
    const state = store.state(ns, "*");
    store.apply(
      ns,
      rows.map(([key, value], i) => ({
        key,
        value: JSON.stringify(value),
        deviceId: "fixture",
        schemaVersion: 1,
        serverSeq: i + 1,
        hlc: { wallTimeMs: 100, counter: i },
        isDeleted: false,
      })),
      state,
      rows.length,
    );
    store.finish(ns, "*", state);
  }
  function run(...args: string[]) {
    const child = Bun.spawnSync(["bun", cli, ...args, "--json", "--data-dir", dir], {
      cwd: dir,
      stderr: "pipe",
    });
    if (child.exitCode !== 0) throw Error(child.stderr.toString());
    return JSON.parse(child.stdout.toString());
  }
  return { dir, run, seed, store };
}

test("reading queries combine the latest device positions, quotes and notes in UTC", () => {
  const { dir, run, seed, store } = fixture();
  const url = "https://example.org/article",
    id = "a".repeat(64);
  const key = (table: string, id: string) => JSON.stringify([table, id]);
  const at = Date.UTC(2026, 10, 10);
  seed("reader", [
    [key("books", "b"), { title: "Book", author: "Writer", spine: [0, 1] }],
    [
      key("readingCheckpoints", "mobile"),
      { bookId: "b", lastRead: at, currentSpineIndex: 1, scrollProgress: 50 },
    ],
    [key("readingCheckpoints", "old"), { bookId: "b", lastRead: at - 10, bookProgress: 0.1 }],
    [
      key("highlights", "h"),
      { bookId: "b", createdAt: new Date(at).toISOString(), selectedText: "A passage" },
    ],
    [
      key("highlights", "x"),
      { bookId: "b", createdAt: at, selectedText: "Hidden", isDeleted: true },
    ],
    [key("notes", "n"), { highlightId: "h", content: "Compare this" }],
  ]);
  seed("arctic", [["article/" + id, { url, title: "Article" }]]);
  seed("arctic-reading", [
    ["session/position/" + id + "/boolean", { savedAt: at + 3000, progress: true }],
    ["session/position/" + id + "/bad-date", { savedAt: "invalid", progress: 1 }],
    ["session/position/" + id + "/bad-percent", { savedAt: at + 2000, progress: 9 }],
    ["session/position/" + id + "/desktop", { savedAt: at + 1000, progress: 0.321 }],
    ["session/position/" + id + "/mobile", { savedAt: at - 1, progress: 0 }],
  ]);
  seed("arctic-annotations", [
    [
      "annotation/a",
      {
        articleURL: url,
        createdAt: at / 1000 - 978307200 + 1,
        quote: { exact: "Exact" },
        isHighlighted: true,
        note: "Interesting",
      },
    ],
  ]);
  store.close();
  const result = run("query", "reading.progress");
  expect(result.rows).toMatchObject([
    { source: "arctic", percent: 32.1 },
    { source: "reader", percent: 75, estimated: true },
  ]);
  expect(result.asOf.reader).toBeTruthy();
  expect(run("query", "reading.highlights").rows).toMatchObject([
    {
      title: "Article",
      quote: "Exact",
      notes: ["Interesting"],
      at: new Date(at + 1000).toISOString(),
    },
    { title: "Book", quote: "A passage", notes: ["Compare this"] },
  ]);
  const match = run("query", "reading.highlights", "--search", "COMPARE", "--source", "reader");
  expect(match.rows).toHaveLength(1);
  expect(Object.keys(match.asOf)).toEqual(["reader"]);
  expect(() => run("query", "reading.progress", "--apply")).toThrow("--apply");
  expect(() => run("query", "reading.progress", "--limit", "0")).toThrow("--limit");
  expect(() => readMirror(dir, "https://wrong.example", () => null)).toThrow("origin");
  expect(() => readMirror(dir, origin, (db) => db.exec("DELETE FROM records"))).toThrow();
});

test("deck commands refuse ambiguous targets and never create a deck from a typo", () => {
  const { dir, run, seed, store } = fixture();
  seed(
    "spaced",
    ["a", "b"].map((id) => {
      const r = operation("deck", id, { id, name: "Topic", description: "", deleted: false }, 1);
      return [r.key, JSON.parse(r.value)];
    }),
  );
  store.close();
  writeFileSync(join(dir, "cards.json"), JSON.stringify([{ front: "Q", back: "A" }]));
  expect(() => run("command", "spaced.deck", "pause", "--deck", "Topic")).toThrow(
    "one existing deck",
  );
  const draft = ["command", "spaced.add", "cards.json", "--deck", "AI / Proposed"];
  expect(run(...draft)).toMatchObject({ newDecks: ["AI / Proposed"], applied: false });
  expect(() => run(...draft, "--apply")).toThrow("one existing deck");
  expect(() => run("command", "spaced.image", "cards.json", "--apply")).toThrow("--apply");
});

test("an AI-looking name cannot opt a personal deck into either add path", () => {
  const { dir, run, seed, store } = fixture();
  const names = ["Personal", "AI / Personal", "AI / Ambiguous", "AI / Ambiguous"];
  seed(
    "spaced",
    names.map((name, index) => {
      const id = index > 1 ? newAiId() : String(index);
      const r = operation("deck", id, { id, name, description: "", deleted: false }, 1);
      return [r.key, JSON.parse(r.value)];
    }),
  );
  const spaced = readSpaced(store.db);
  store.close();
  const card = { front: "Q", back: "A" };
  writeFileSync(join(dir, "cards.json"), JSON.stringify([card]));
  for (const deck of new Set(names)) {
    expect(() =>
      planChangeSet(
        { version: "spaced-changes-v1", changes: [{ action: "create", deck, ...card }] },
        spaced,
      ),
    ).toThrow();
    expect(() => run("command", "spaced.add", "cards.json", "--deck", deck, "--apply")).toThrow(
      /topic|AI-generated|one existing deck/,
    );
    expect(() => run("command", "spaced.deck", "create", "--deck", deck, "--apply")).toThrow(
      /topic|unmarked|one existing deck/,
    );
  }
  expect(run("query", "spaced.decks", "--search", "Personal").rows).toMatchObject([
    { aiGenerated: false },
    { aiGenerated: false },
  ]);
});

test.skipIf(!Bun.which("rsvg-convert"))(
  "render and reuse a local diagram, preview duplicates and protect existing files",
  () => {
    const { dir, run, seed, store } = fixture();
    const id = newAiId();
    const deck = operation(
      "deck",
      id,
      { id, name: "AI / Topic", description: "", deleted: false },
      1,
    );
    seed("spaced", [[deck.key, JSON.parse(deck.value)]]);
    store.close();
    writeFileSync(
      join(dir, "my diagram.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="80" height="40"/></svg>',
    );
    const image = () => run("command", "spaced.image", "my diagram.svg");
    expect(image().type).toBe("image/png");
    const card = { front: "Q", back: image().markdown };
    writeFileSync(join(dir, "cards.json"), JSON.stringify([card, card]));
    const preview = run("command", "spaced.add", "cards.json", "--deck", "AI / Topic");
    expect(preview.images).toHaveLength(1);
    expect(preview.items[1].skip).toBeTruthy();
    expect(preview.items[0].change.back).toContain("/files/xxh64:");
    writeFileSync(join(dir, "my diagram.png"), "other");
    expect(image).toThrow("different PNG");
  },
);
