import { join } from "node:path";
import { tmpdir } from "node:os";
import { createSessionUsage } from "../../src/host/session-usage";
import { createUsageReport } from "../../src/host/usage-report";
import { desktopAntigravity } from "../../src/host/agy-history";
import { database } from "../../src/host/vault/database";
import {
  appendFile,
  utimes,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
  symlink,
} from "node:fs/promises";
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

test("Desktop bills each conversation step once across mirrors, nested agents and appends", async () => {
  const home = await root();
  const child = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6e";
  const leaf = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6f";
  const when = new Date(2026, 10, 1, 10).toISOString();
  const stamp = (file: string, time = when) => utimes(file, new Date(time), new Date(time));
  const row = (extra: object = {}) =>
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      source: "MODEL",
      step_index: 3,
      created_at: when,
      model: "gemini-4-neon-xhigh",
      input_tokens: 100,
      cache_read_tokens: 500,
      output_tokens: 20,
      ...extra,
    }) + "\n";
  const folder = transcript(home);
  for (const conversation of [uuid, child, leaf]) {
    const path = folder.replace(uuid, conversation);
    await mkdir(path, { recursive: true });
    const data = row() + row() + row({ step_index: 4, type: "TOOL_RESULT", source: "TOOL" });
    await writeFile(join(path, "transcript_full.jsonl"), data);
    await stamp(join(path, "transcript_full.jsonl"));
    if (conversation !== leaf) {
      await writeFile(join(path, "transcript.jsonl"), data);
      await stamp(join(path, "transcript.jsonl"));
    }
  }
  const writer = await database(join(home, ".gemini", "antigravity", "conversation_summaries.db"));
  try {
    writer.exec(`CREATE TABLE conversation_summaries(conversation_id TEXT,parent_conversation_id TEXT);
  INSERT INTO conversation_summaries VALUES ('${child}','${uuid}'),('${leaf}','${child}'),('${child}','${uuid}'),('${uuid}','${leaf}');`);
  } finally {
    writer.close();
  }
  const cli = agyTranscript(home, uuid);
  await mkdir(join(cli, ".."), { recursive: true });
  await writeFile(cli, row());
  const open = () =>
    createUsageReport({
      home: () => home,
      now: () => Date.parse(when),
      cachePath: join(home, "hours.json"),
    }).report("2026-11-01", "2026-11-01");
  const report = await open();
  expect(report).toMatchObject({
    files: 3,
    rows: [
      {
        agent: "agy",
        model: "gemini-4-neon",
        requests: 3,
        input: 300,
        cacheRead: 1500,
        output: 60,
        unpriced: 0,
      },
    ],
  });
  expect(report.rows[0]!.cost).toBeCloseTo((3 * (100 * 3 + 500 * 0.15 + 20 * 15)) / 1e6, 9);
  expect((await open()).files).toBe(0);
  const session = { agent: "acp" as const, id, cwd: home, name: "Antigravity Desktop" };
  const inspect = createSessionUsage({ home: () => home });
  const { spend } = await inspect.thread([session, session], id);
  expect(spend.total).toBeCloseTo(report.rows[0]!.cost, 9);
  expect(spend.subagents.count).toBe(2);
  expect(spend.subagents.cost).toBeCloseTo((spend.total * 2) / 3, 9);
  const file = join(folder.replace(uuid, child), "transcript.jsonl");
  await appendFile(
    file,
    row({ output_tokens: 25 }) +
      row({ type: "CHECKPOINT", source: "SYSTEM", step_index: 8, model: undefined }),
  );
  await stamp(file);
  const update = await open();
  expect(update.files).toBe(1);
  expect(update.rows).toMatchObject([
    { requests: 3, output: 65 },
    { model: "antigravity-checkpoint", requests: 1, output: 20, cost: 0, unpriced: 1 },
  ]);
  expect((await open()).rows).toEqual(update.rows);
  const tomorrow = new Date(2026, 10, 2, 1).toISOString();
  const next = () =>
    createUsageReport({
      home: () => home,
      cachePath: join(home, "hours.json"),
      now: () => Date.parse(tomorrow),
    }).report("2026-11-01", "2026-11-02");
  await appendFile(file, row({ created_at: tomorrow, step_index: 9 }));
  await stamp(file, tomorrow);
  await next();
  await appendFile(file, row({ created_at: tomorrow, output_tokens: 32 }));
  await stamp(file, tomorrow);
  expect((await next()).rows).toEqual([
    ...update.rows,
    {
      ...report.rows[0],
      day: "2026-11-02",
      requests: 1,
      input: 100,
      cacheRead: 500,
      output: 20,
      cost: expect.any(Number),
    },
  ]);
});
