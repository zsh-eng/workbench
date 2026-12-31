import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vite-plus/test";
import { planLegacy, type LegacyAsset, type LegacyRow } from "../scripts/journal-legacy";

const secret = new Uint8Array(32).fill(17);
const midnight = Date.parse("2026-10-05T00:00:00+08:00") / 1000;
function row(
  seq: number,
  id: number,
  body: object,
  edit?: number,
  date = midnight,
  chat = -34351674,
): LegacyRow {
  const msg = { message_id: id, chat: { id: chat }, date, edit_date: edit, ...body };
  const envelope = seq % 2 ? "message" : "channel_post";
  return {
    id: "telegram:" + seq,
    chat: String(chat),
    message: id,
    seq,
    raw: JSON.stringify({ update_id: seq, [edit ? "edited_" + envelope : envelope]: msg }),
    received: new Date(date * 1000).toISOString(),
    ignored: Number(!!edit),
    revision: Number(!!edit),
  };
}
const photo = (file_unique_id: string, caption = "", media_group_id?: string) => ({
  photo: [
    { file_unique_id: "tiny", width: 8, height: 8 },
    { file_unique_id, width: 480, height: 640 },
  ],
  caption,
  media_group_id,
});
const voice = { voice: { file_unique_id: "take-1", duration: 3 }, caption: "For tomorrow" };
const asset = (seq: number, file: string, transcript: string | null = null): LegacyAsset => ({
  capture: "telegram:" + seq,
  file,
  recorded: 1,
  duration: null,
  transcript,
});

it("orders all edits by edit time then update ID, isolating chats and preserving creation ties", () => {
  const rows = [
    row(2, 1, { text: "另一个 🌊" }, undefined, midnight, -555777),
    row(1, 1, { text: "Early" }),
    row(4, 1, { text: "Third" }, midnight + 12),
    row(3, 1, { text: "Last" }, midnight + 13),
    row(5, 1, { text: "Second" }, midnight + 4),
    row(6, 1, { text: "Fourth" }, midnight + 12),
  ];
  const planned = planLegacy(rows, [], secret);
  expect(planLegacy(rows.reverse(), [], secret)).toEqual(planned);
  const [a, b] = planned.messages;
  expect(a.revisions.map((r) => r.body)).toEqual(
    ["Early", "Second", "Third", "Fourth", "Last"].map((text) => ({
      kind: "text",
      text,
      links: [],
    })),
  );
  expect(a.createdAt).toBe(midnight * 1000);
  expect(b.revisions[0].body).toMatchObject({ text: "另一个 🌊" });
  expect(a.source.key).toMatch(/^[a-f0-9]{64}$/);
  expect(a.source).not.toEqual(b.source);
  expect(new Set(a.revisions.map((r) => r.key)).size).toBe(5);
  const later = planLegacy([...rows, row(7, 1, { text: "Again" }, midnight + 20)], [], secret)
    .messages[0];
  expect(later.source).toEqual(a.source);
  expect(later.revisions.slice(0, -1)).toEqual(a.revisions);
  expect(planLegacy(rows, [], new Uint8Array(32)).messages[0].source).not.toEqual(a.source);
});

it("retains each caption and photo slot across midnight and replacements, looking up files on original captures", () => {
  const rows = [
    row(2, 12, photo("second", "Two", "group")),
    row(1, 11, photo("first", "One", "group"), undefined, midnight - 1),
    row(3, 11, photo("replaced", "One edited", "group"), midnight + 9, midnight - 1),
  ];
  const assets = [asset(1, "first"), asset(1, "replaced"), asset(2, "tiny")];
  const {
    messages: [album],
    report,
  } = planLegacy(rows, assets, secret);
  expect(album.createdAt).toBe((midnight - 1) * 1000);
  const [before, after] = album.revisions.map((r) =>
    r.body.kind === "photos" ? r.body.photos : [],
  );
  expect(before).toMatchObject([
    { text: "One", recorded: true },
    { text: "Two", recorded: false },
  ]);
  expect(after[0].text).toBe("One edited");
  expect(after[0].key).not.toBe(before[0].key);
  expect(after[1]).toEqual(before[1]);
  expect(report).toMatchObject({
    messages: 1,
    edits: 1,
    albums: 1,
    gaps: { unverifiedMedia: 2, missingMedia: 1, multipleCaptions: 2 },
  });
});

it("keeps voice, hidden links and venue details separate and reports conflicting transcripts", () => {
  const rows = [
    row(1, 1, voice),
    row(2, 2, {
      venue: {
        location: { latitude: 1, longitude: -99, horizontal_accuracy: 25 },
        title: "Park",
        address: "Fourth",
      },
    }),
    row(3, 3, { text: "Map", entities: [{ type: "text_link", url: "https://example.test/map" }] }),
    row(4, 4, { document: { file_unique_id: "take-2", mime_type: "audio/mp4" } }),
  ];
  const file = asset(1, "take-1", "Riverside");
  const { messages, report } = planLegacy(rows, [file, asset(1, "take-1")], secret);
  expect(messages.map((m) => m.revisions[0].body)).toMatchObject([
    { kind: "voice", text: "For tomorrow", duration: 3000, transcript: "Riverside" },
    { kind: "place", label: "Park\nFourth", latitude: 1, longitude: -99, accuracy: 25 },
    { kind: "text", text: "Map", links: ["https://example.test/map"] },
    { kind: "voice", file: { recorded: false } },
  ]);
  expect(report.gaps).toMatchObject({
    missingTranscripts: 1,
    missingDurations: 1,
    missingMedia: 1,
    richText: 1,
  });
  expect(
    planLegacy(rows, [file, { ...file, transcript: "Another" }], secret).report.held
      .conflictingTranscripts,
  ).toBe(1);
});

it("accounts for every skipped capture and holds a whole message or album when one revision is unsupported", () => {
  const rows = [
    row(1, 1, { text: "Original" }),
    row(2, 1, { video: {}, caption: "Video" }, midnight + 1),
    row(3, 2, { text: "Orphan" }, midnight + 9),
    row(4, 3, { text: "Duplicate" }),
    row(5, 3, { text: "Duplicate" }),
    row(6, 4, photo("f", "A", "mix")),
    row(7, 5, { ...voice, media_group_id: "mix" }),
    { ...row(8, 6, { text: "Ignored" }), ignored: 1 },
    { ...row(9, 7, {}), raw: "{" },
    row(10, 8, { location: { latitude: 91, longitude: 33 } }),
    { ...row(11, 9, { text: "Edit" }, midnight + 5), revision: 0 },
  ];
  expect(planLegacy(rows, [], secret).report).toMatchObject({
    captures: 11,
    ignored: 1,
    plannedCaptures: 0,
    heldCaptures: 10,
    held: { invalid: 3, orphanEdits: 1, duplicateRoots: 2, incompatibleAlbum: 2, unsupported: 2 },
  });
});

const cli = fileURLToPath(new URL("../scripts/journal-audit.ts", import.meta.url));
function run(...args: string[]) {
  return spawnSync("bun", ["--no-env-file", cli, ...args], { encoding: "utf8", timeout: 10000 });
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "damai-audit-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "private-fixture.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE captures(id TEXT, telegram_chat_id TEXT, telegram_message_id INTEGER,
      telegram_update_id INTEGER, received_at TEXT, raw_update_json TEXT, processing_state TEXT,
      capture_channel TEXT, capture_environment TEXT);
    CREATE TABLE task_events(source_capture_id TEXT,event_type TEXT);
    CREATE TABLE media_assets(source_capture_id TEXT,telegram_file_unique_id TEXT,transcript_text TEXT,
      duration_seconds INTEGER,state TEXT,local_path TEXT,vault_path TEXT);
    INSERT INTO task_events VALUES('telegram:2','journal_revision'),('telegram:2','journal_revision');
    INSERT INTO media_assets VALUES('telegram:3','take-1','private-fixture transcript',3,'downloaded','/never-follow',NULL);
  `);
  const insert = db.prepare("INSERT INTO captures VALUES(?,?,?,?,?,?,?,?,?)");
  for (const r of [
    row(1, 1, { text: "private-fixture" }),
    row(2, 1, { text: "Edited" }, midnight + 1),
    row(3, 2, voice),
    row(4, 3, { text: "Task" }),
    row(5, 4, { text: "Dev" }),
  ])
    insert.run(
      r.id,
      r.chat,
      r.message,
      r.seq,
      r.received,
      r.raw,
      r.ignored ? "ignored" : "exported",
      r.seq === 4 ? "tasks" : "journal",
      r.seq === 5 ? "development" : "production",
    );
  db.close();
  chmodSync(path, 0o400);
  return { dir, path };
}

it("audits a cloned SQLite database with no sidecars, writes, personal data or non-journal rows", () => {
  const { dir, path } = fixture();
  const bytes = readFileSync(path);
  const mtime = statSync(path).mtimeMs;
  const result = run("--snapshot", path);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).not.toMatch(
    /private-fixture|telegram:|never-follow|34351674|Edited|take-1|tomorrow/i,
  );
  expect(JSON.parse(result.stdout)).toMatchObject({
    mode: "dry-run",
    mediaBytesChecked: false,
    captures: 3,
    plannedCaptures: 3,
    messages: 2,
    edits: 1,
    gaps: { unverifiedMedia: 1, missingTranscripts: 0 },
  });
  expect(readFileSync(path)).toEqual(bytes);
  expect(statSync(path).mtimeMs).toBe(mtime);
  expect(readdirSync(dir)).toEqual(["private-fixture.sqlite"]);
});

it("fails closed without echoing arguments on implicit, ambiguous, linked, live or malformed sources", () => {
  const { path, dir } = fixture();
  const link = join(dir, "alias.sqlite");
  symlinkSync(path, link);
  const bad = join(dir, "private-fixture-bad.sqlite");
  writeFileSync(bad, "unreadable", { mode: 0o600 });
  writeFileSync(path + "-wal", "private-fixture wal");
  for (const args of [
    [],
    ["--snapshot", path, "--write"],
    ["--snapshot", link],
    ["--snapshot", path],
    ["--snapshot", bad],
  ]) {
    const result = run(...args);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toMatch(/private-fixture|unreadable/);
  }
});

it("never previews half an album when a slot is missing, malformed, ignored or too large", () => {
  const rows = [row(1, 11, photo("one", "A", "group")), row(2, 12, photo("two", "B", "group"))];
  const malformed = row(3, 13, { media_group_id: "group", photo: [] });
  const ignored = { ...row(4, 14, photo("four", "D", "group")), ignored: 1 };
  const large = Array.from({ length: 13 }, (_, i) =>
    row(i + 1, i + 1, photo("f" + i, "", "large")),
  );
  for (const group of [rows.slice(0, 1), [...rows, malformed], [...rows, ignored], large]) {
    const { messages, report } = planLegacy(group, [], secret);
    expect(messages).toHaveLength(0);
    expect(report.ignored + report.heldCaptures).toEqual(group.length);
    expect(report.held.incompatibleAlbum).toBeGreaterThan(0);
  }
});

it("keeps the original timezone through edits and holds ambiguous recording metadata regardless of row order", () => {
  const root = row(1, 1, { text: "Daylight" });
  const edit = row(2, 1, { text: "Later" }, midnight + 1);
  expect(planLegacy([root, edit], [], secret).messages[0].offset).toBe(480);
  expect(
    planLegacy([root, edit], [], secret, (at) => (at === midnight * 1000 ? -300 : -240)).messages[0]
      .offset,
  ).toBe(-300);
  const doc = row(3, 2, { document: { file_unique_id: "clip", mime_type: "audio/mpeg" } });
  const recordings = [2, 4].map((duration) => ({ ...asset(3, "clip"), duration }));
  const first = planLegacy([doc], recordings, secret);
  expect(first.report.held.invalid).toBe(1);
  expect(planLegacy([doc], recordings.reverse(), secret)).toEqual(first);
});
