import { join } from "node:path";
import { tmpdir } from "node:os";
import { desktopAntigravity } from "../../src/host/agy-history";
import { database } from "../../src/host/vault/database";
import { mkdir, mkdtemp, readdir, rm, writeFile, symlink } from "node:fs/promises";
import { afterEach, test, expect } from "vite-plus/test";
import {
  desktopVideoRoot,
  desktopPage,
  agyHistory,
  agyTranscript,
} from "../../src/host/agy-transcript";
import { desktopAgyPrefix } from "../../src/shared/found-sessions";

const dirs: string[] = [];
afterEach(async () => {
  for (const path of dirs.splice(0)) await rm(path, { recursive: true, force: true });
});
const root = async () => {
  const tmp = await mkdtemp(join(tmpdir(), "med-quotes-"));
  dirs.push(tmp);
  return tmp;
};
const uuid = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const id = desktopAgyPrefix + uuid;
const transcript = (home: string) =>
  join(home, ".gemini", "antigravity", "brain", uuid, ".system_generated", "logs");
const step = (content: string, type = "USER_INPUT") =>
  JSON.stringify({ content, type, created_at: "2026-11-01T10:00:00Z" }) + "\n";
const prompt = (request: string, meta: string) =>
  step(
    `<USER_REQUEST>\n${request}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n${meta}\n</ADDITIONAL_METADATA>`,
  );
const quote = (value: string) => "@[Quote] is a [Text Block]:\n" + value;

test("both Antigravity stores preserve interleaved selections, never other metadata", async () => {
  const home = await root();
  const folder = transcript(home);
  await mkdir(folder, { recursive: true });
  const log =
    step("The sea is calm.\nMeet at the pier.", "PLANNER_RESPONSE") +
    prompt("@[Quote] yes @[Quote] by noon", quote("sea is calm") + "\n" + quote("the pier")) +
    prompt(
      "@[Quote] when?",
      quote("The sea is calm.\nMeet at the pier.") + "\n@[File] is a [File]:\nSENTINEL",
    ) +
    prompt("@[Quote] missing", "SENTINEL") +
    prompt("@[Quote] extra", quote("the pier") + "\n\nCurrent file: SENTINEL") +
    step("<USER_REQUEST>\ntruncated\n<ADDITIONAL_METADATA>\nSENTINEL");
  await writeFile(join(folder, "transcript.jsonl"), log);
  const cli = agyTranscript(home, uuid);
  await mkdir(join(cli, ".."), { recursive: true });
  await writeFile(cli, log);
  const desktop = await desktopPage(home, id);
  const updates = desktop.events.map((e) => e.update);
  expect(updates.slice(1)).toEqual((await agyHistory(home, uuid)).slice(1));
  expect(
    updates.filter((u) => u.sessionUpdate === "user_message_chunk").map((u) => u.content),
  ).toEqual(
    [
      "<quote>sea is calm</quote> yes <quote>the pier</quote> by noon",
      "<quote>The sea is calm.\nMeet at the pier.</quote> when?",
      "@[Quote] missing",
      "@[Quote] extra",
      "truncated",
    ].map((text) => ({ type: "text", text })),
  );
  expect(JSON.stringify(desktop)).not.toContain("SENTINEL");
});
test("Desktop pages do not lose the first turn, duplicate lines or follow a transcript symlink", async () => {
  const home = await root();
  const folder = transcript(home);
  await mkdir(folder, { recursive: true });
  const path = join(folder, "transcript.jsonl");
  const log = step("first") + step("a".repeat(1024), "unknown").repeat(4100) + step("last");
  await writeFile(path, log);
  const tail = await desktopPage(home, id);
  expect(tail.start).toBeGreaterThan(0);
  const head = await desktopPage(home, id, tail.start);
  const all = await desktopPage(home, id, undefined, true);
  expect(all.events).toHaveLength(2);
  expect([...head.events, ...tail.events]).toEqual(all.events);
  expect(head.start).toBe(0);
  await rm(path);
  await writeFile(join(home, "other"), step("not a conversation"));
  await symlink(join(home, "other"), path);
  expect((await desktopPage(home, id)).events).toEqual([]);
});

test("Desktop sees an open WAL and leaves a closed index untouched", async () => {
  const home = await root();
  const folder = join(home, ".gemini", "antigravity");
  await mkdir(folder, { recursive: true });
  const name = "conversation_summaries.db";
  const writer = await database(join(folder, name));
  try {
    writer.exec(`CREATE TABLE conversation_summaries
      (conversation_id TEXT, title TEXT, workspace_uris TEXT, last_modified_time TEXT, parent_conversation_id TEXT);
      INSERT INTO conversation_summaries VALUES
      ('${uuid}', 'Harbour', '["file:///local%20repo"]', '2026-11-02 05:00:01.123456+00:00', ''),
      ('${uuid}', 'No checkout', '[]', '2026-11-02 05:00:01+00:00', '');`);
    expect(await desktopAntigravity(home)).toMatchObject([
      { id, cwd: "/local repo", title: "Harbour" },
    ]);
  } finally {
    writer.close();
  }
  expect(await readdir(folder)).toEqual([name]);
  expect(await desktopAntigravity(home)).toMatchObject([
    { id, cwd: "/local repo", title: "Harbour" },
  ]);
  expect(await readdir(folder)).toEqual([name]);
});

test("Desktop media stays inside its own uploads, and agent messages retain the recipient", async () => {
  const home = await root();
  const dir = transcript(home);
  const uploads = join(dir, "../../.user_uploaded");
  await mkdir(dir, { recursive: true });
  await mkdir(uploads, { recursive: true });
  const path = join(uploads, "media_1_abcd.jpg");
  await writeFile(path, "test");
  const link = join(uploads, "media_2_abcd.jpg");
  await symlink(path, link);
  const media = [path, link, join(dir, "other")].map((uri) => ({ uri, mime_type: "image/jpeg" }));
  await writeFile(
    join(dir, "transcript.jsonl"),
    [
      { step_index: 1, type: "USER_INPUT", content: "Look", media },
      {
        step_index: 2,
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "send_message", args: { Recipient: '"Reviewer"', Message: '"Check this"' } },
        ],
      },
    ]
      .map((s) => JSON.stringify(s))
      .join("\n") + "\n",
  );
  const { events } = await desktopPage(home, id);
  expect(events.map((e) => e.update)).toMatchObject([
    { content: { text: "Look" } },
    { content: { type: "image", data: "dGVzdA==" } },
    { content: { type: "resource_link" } },
    { content: { type: "resource_link" } },
    { _meta: { med: { exchange: { peer: "Reviewer", body: "Check this" } } } },
  ]);
});

test("Desktop clips stay on the correct prompt and never resolve an external or symlinked target", async () => {
  const home = await root();
  const dir = transcript(home),
    uploads = join(dir, "../../.user_uploaded");
  await mkdir(dir, { recursive: true });
  await mkdir(uploads, { recursive: true });
  const name = "media_12_abcd.mp4",
    path = join(uploads, name),
    link = "media_13_abcd.mp4";
  await writeFile(path, "clip");
  await symlink(path, join(uploads, link));
  const row = (uri: string) =>
    JSON.stringify({
      type: "USER_INPUT",
      content: "Watch",
      media: [{ uri, mime_type: "application/octet-stream" }],
    });
  await writeFile(
    join(dir, "transcript.jsonl"),
    row(path) +
      "\n" +
      step("OK", "PLANNER_RESPONSE") +
      row("https://example.invalid/private.pdf?token=secret") +
      "\n",
  );
  const { events } = await desktopPage(home, id);
  const updates = events
    .map((e) => e.update)
    .filter((u) => u.sessionUpdate === "user_message_chunk");
  expect(updates).toMatchObject([
    { content: { text: "Watch" } },
    { content: { name, video: { path: name } } },
    { content: { text: "Watch" } },
    { content: { name: "private.pdf" } },
  ]);
  expect(updates[0]?.messageId).not.toEqual(updates[2]?.messageId);
  expect(JSON.stringify(updates)).not.toContain("secret");
  expect(await desktopVideoRoot(home, id, name)).toBeTruthy();
  for (const invalid of [link, "../" + name, "media_123.pdf", path])
    expect(await desktopVideoRoot(home, id, invalid)).toBeUndefined();
});
