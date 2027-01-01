import { afterEach, expect, test, vi } from "vite-plus/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodexHistory } from "../../src/host/codex-history";
import { lockFolders } from "../../src/host/agent-locks";
import { createSessionSearch } from "../../src/host/session-search";
import { withPiPrompts } from "../../src/host/agent-transcripts";
import { readCodexRollout } from "../../src/shared/agent-session-codex";
import type { SessionEvent } from "../../src/shared/agent-session";
import { createSessionStore } from "../../src/web/data/session-store";

// A real JSON-RPC subprocess, without any agent binaries, credentials or accounts.
const fake = String.raw`
const {createInterface}=require('node:readline');
createInterface({input:process.stdin}).on('line',line=>{
 const {method,id,params:p}=JSON.parse(line);
 if(id===undefined)return;
 const row=id=>({id,originator:id==="first1"?"Codex Desktop":"codex_cli_rs",name:id,cwd:'/repo',preview:'crossing',createdAt:1,updatedAt:2});
 const turn=id=>({id,status:'completed',items:[{type:'agentMessage',id:"message",text:id},{type:'commandExecution',id:"call",command:'date',aggregatedOutput:"private output"}]});
 let result={};
 if(method==="thread/list")result=p.archived?{data:[row("archive")]}:p.cursor?{data:[row("second"),row("first1")]}:{data:[row("first1")],nextCursor:"more"};
 if(method==="thread/turns/list" && p.itemsView==="full"){
  result=p.cursor?{data:[turn("older")],nextCursor:p.threadId==="cycle"?"same":null}:{data:[turn("newer")],nextCursor:"same"};
 }
 if(method==="thread/turns/list" && p.threadId==="media") result={data:[{id:"step",status:"completed",items:[
 {type:"userMessage",id:"pic",content:[{type:"localImage",path:"/private/photo.png"},{type:"image",url:"data:image/png;base64,YQ=="}]},
 {type:"collabAgentToolCall",id:"mail",tool:"sendMessage",status:"completed",prompt:"Check tide",receiverThreadIds:["recipient"]}
 ]}]};
 if(method==="thread/turns/list" && p.threadId==="progress") result={data:[{id:"step",status:"completed",items:[
   {type:"agentMessage",id:"update",phase:"commentary",text:"Reading the tide tables"},
   {type:"commandExecution",id:"call",command:"date"}
 ]}]};
 if(method==="thread/fork")result={thread:{id:"copy",turns:[turn(p.threadId==="legacy"?"wrong":p.lastTurnId)]}};
 process.stdout.write(JSON.stringify({id,result})+"\n");
});
`;
const homes: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "med-history-"));
  homes.push(home);
  vi.stubEnv("MED_HOME_DIR", home);
  vi.stubEnv("HOME", home);
  vi.stubEnv("CODEX_HOME", join(home, "desktop"));
  const history = createCodexHistory(async () => ({
    id: "codex",
    name: "Codex",
    kind: "codex",
    available: true,
    command: process.execPath,
    args: ["-e", fake],
  }));
  return { home, history };
}
test("resume follows both Codex indexes, merges duplicates and uses the configured lock folder", async () => {
  const { home, history } = await fixture();
  const search = createSessionSearch({
    home: () => home,
    codexNames: async () => new Map(),
    indexed: history.list,
  });
  expect(
    (await search.find("crossing", 50, { project: () => undefined })).map((row) => row.id),
  ).toEqual(["first1", "second", "archive"]);
  expect(await search.lookup("codex:second")).toMatchObject([{ id: "second", cwd: "/repo" }]);
  expect(lockFolders().codex).toBe(join(home, "desktop", "thread-writer-locks"));
});
test("Resume shows recent and older files before a blocked Desktop probe and shares it while typing", async () => {
  const { home } = await fixture();
  const folder = join(home, ".claude/projects/harbor");
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "autumn.jsonl"),
    JSON.stringify({
      type: "user",
      cwd: "/repo",
      message: { role: "user", content: "Autumn timetable" },
    }) + "\n",
  );
  const row = {
    agent: "codex" as const,
    id: "desktop",
    title: "Desktop only",
    cwd: "/repo",
    mtimeMs: 1,
    createdAt: 1,
  };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const indexed = vi.fn<() => Promise<(typeof row)[]>>(async () => {
    await gate;
    return [row];
  });
  const search = createSessionSearch({
    home: () => home,
    codexNames: async () => new Map(),
    indexed,
  });
  const recent = () => [{ ...row, id: "recent1", title: "Current tide" }];
  const scope = { project: () => "Harbor" };
  expect(await search.progress("", 51, scope, "recent", recent)).toMatchObject({
    more: "local",
    sessions: [{ id: "recent1" }],
  });
  expect(await search.progress("claude autumn", 51, scope, "local", recent)).toMatchObject({
    more: "full",
    sessions: [{ id: "autumn" }],
  });
  const pending = search.progress("desktop only", 51, scope, "recent", recent);
  release();
  expect(await pending).toEqual({ sessions: [row] });
  expect((await search.progress("harbor", 51, scope, "recent", recent)).sessions).toHaveLength(2);
  expect(indexed).toHaveBeenCalledTimes(1);
});

test("indexed attachments and collaboration use the same content and exchange events", async () => {
  const { history } = await fixture();
  const { events } = await history.firstPage("media");
  expect(events.map((e) => e.update)).toMatchObject([
    { content: { type: "resource_link", name: "photo.png" } },
    { content: { type: "image", data: "YQ==" } },
    { _meta: { med: { exchange: { direction: "to", body: "Check tide" } } } },
  ]);
  expect(JSON.stringify(events)).not.toContain("/private/");
});
test("indexed progress without an answer stays with its tools and cannot be forked as a reply", async () => {
  const { history } = await fixture();
  const { events } = await history.firstPage("progress");
  const store = createSessionStore();
  store.applyAll(events);
  expect(store.getSnapshot().items).toMatchObject([
    { kind: "agent", commentary: true },
    { kind: "tool" },
  ]);
  expect(store.getSnapshot().items[0]).not.toHaveProperty("completedTurnId");
});

test("a verified Desktop page feeds just the next matching stream", async () => {
  const { history } = await fixture();
  await history.verify("first1");
  const different = await history.firstPage("second");
  const first = await history.firstPage("first1");
  // Only a fresh read allocates another, decreasing cursor handle.
  expect(first.start).toBeGreaterThan(different.start);
  expect((await history.firstPage("first1")).start).toBeLessThan(different.start);
});

test("indexed pages are thread scoped, compact, ordered and terminate on a bad cursor", async () => {
  const { history } = await fixture();
  const first = await history.page("first1");
  expect(first.start).toBeGreaterThan(0);
  expect(JSON.stringify(first)).not.toContain("private output");
  await expect(history.page("second", first.start)).rejects.toThrow("Codex could not read");
  const earlier = await history.page("first1", first.start);
  expect(earlier.start).toBe(0);
  const store = createSessionStore();
  store.applyAll(first.events);
  store.prepend(earlier.events);
  expect(store.getSnapshot().items.filter((i) => i.kind === "agent")).toMatchObject([
    { text: "older", completedTurnId: "older" },
    { text: "newer", completedTurnId: "newer" },
  ]);
  await expect(
    history.page("cycle", undefined, { all: true, signal: new AbortController().signal }),
  ).rejects.toThrow("Codex could not read");
  expect(await history.fork("first1", "older")).toBe("copy");
  await expect(history.fork("legacy", "older")).rejects.toThrow("Codex could not fork");
});
test("a local Codex reply only becomes forkable at task_complete, with the turn ID", () => {
  const rows = [
    {
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        id: "msg",
        content: [{ type: "output_text", text: "Here" }],
      },
    },
    { type: "event_msg", payload: { type: "task_complete", turn_id: "turn" } },
  ];
  const events = readCodexRollout(
    rows.map((row) => JSON.stringify({ ...row, timestamp: "2026-11-01T12:00:00Z" })).join("\n"),
  );
  const store = createSessionStore();
  store.apply(events[0]!);
  expect(store.getSnapshot().items[0]).not.toHaveProperty("completedTurnId");
  store.apply(events[1]!);
  expect(store.getSnapshot().items[0]).toMatchObject({ id: "msg", completedTurnId: "turn" });
});
test("Med-owned Pi prompts use native IDs only where the logs agree", () => {
  const message = (text: string, messageId?: string): SessionEvent => ({
    at: 0,
    update: { sessionUpdate: "user_message_chunk", content: { type: "text", text }, messageId },
  });
  const log = [message("first"), message("second")];
  const native = [message("first", "pi-prompt:1"), message("second", "pi-prompt:2")];
  expect(withPiPrompts(log, native)).toEqual(native);
  const repeated = [message("continue"), message("continue")];
  expect(withPiPrompts(repeated, [message("continue", "pi-prompt:1")])).toEqual(repeated);
  expect(withPiPrompts(log, [message("different", "pi-prompt:3")])).toEqual(log);
});

test("Resume scopes the first page before limiting and reuses the selected indexed result", async () => {
  const { home, history } = await fixture();
  // An additional indexed session arrives between opening Desktop and All local.
  // Resolving the selection against the older Desktop snapshot would miss it.
  const indexed = vi.fn<(desktop: boolean) => ReturnType<typeof history.list>>(async (desktop) => {
    const rows = await history.list();
    return desktop ? rows.filter((row) => row.id !== "second") : rows;
  });
  const search = createSessionSearch({
    home: () => home,
    codexNames: async () => new Map(),
    indexed,
  });
  const scope = { project: () => undefined, desktopOnly: true };
  const recent = () => [
    { agent: "codex" as const, id: "ignored", title: "newest", mtimeMs: 3, createdAt: 3 },
    {
      agent: "codex" as const,
      application: "chatgpt" as const,
      id: "test2",
      title: "second",
      mtimeMs: 2,
      createdAt: 2,
    },
  ];
  expect((await search.progress("", 1, scope, "recent", recent)).sessions.map((r) => r.id)).toEqual(
    ["test2"],
  );
  expect((await search.find("ChatGPT", 10, scope)).map((r) => r.id)).toEqual(["first1"]);
  expect((await search.lookup("codex:first1")).map((r) => r.id)).toEqual(["first1"]);
  expect(indexed).toHaveBeenCalledExactlyOnceWith(true);
  expect(await search.find("", 20, { ...scope, desktopOnly: false })).toHaveLength(3);
  expect((await search.lookup("codex:second")).map((r) => r.id)).toEqual(["second"]);
  expect(indexed).toHaveBeenCalledTimes(2);
});
test("Desktop Claude uses the title for the matching CLI session only, including a large first prompt", async () => {
  const { home } = await fixture();
  const projects = join(home, ".claude/projects/repo");
  const desktop = join(
    home,
    "Library/Application Support/Claude/claude-code-sessions/account/workspace",
  );
  for (const dir of [projects, desktop]) await mkdir(dir, { recursive: true });
  for (const [id, entrypoint] of [
    ["desktop1", "claude-desktop"],
    ["console1", "cli"],
    ["unknown1", "sdk-cli"],
  ] as const) {
    const row = {
      type: "user",
      entrypoint,
      cwd: "/repo",
      sessionId: id,
      message: { role: "user", content: "Check this harbour" },
      padding: "x".repeat(80000),
    };
    await writeFile(join(projects, id + ".jsonl"), JSON.stringify(row) + "\n");
  }
  const sidecar = async (n: number, cliSessionId: string, title: string) =>
    writeFile(
      join(desktop, `local_00000000-0000-4000-8000-00000000000${n}.json`),
      JSON.stringify({ cliSessionId, title, unrelated: "private settings" }),
    );
  await sidecar(1, "desktop1", "North pier");
  await sidecar(2, "unmatched", "Unlinked");
  await sidecar(3, "console1", "Another app");
  const search = createSessionSearch({ home: () => home, codexNames: async () => new Map() });
  const rows = await search.find("Claude North", 10, {
    project: () => undefined,
    desktopOnly: true,
  });
  expect(rows).toMatchObject([
    { agent: "claude", application: "claude", title: "North pier", id: "desktop1" },
  ]);
  expect(JSON.stringify(rows)).not.toContain("private settings");
  expect(await search.find("", 10, { project: () => undefined, desktopOnly: true })).toHaveLength(
    1,
  );
  expect(await search.find("harbour", 10)).toHaveLength(3);
});
test("Desktop search gets Antigravity without waiting for a provider and keeps it distinct from the CLI", async () => {
  const { home } = await fixture();
  const id = "agy-desktop-01234567";
  const desktop = async () => [
    {
      id,
      agent: "agy" as const,
      application: "antigravity" as const,
      title: "Harbour",
      mtimeMs: 1,
      createdAt: 1,
    },
  ];
  let release!: (rows: []) => void;
  const waiting = new Promise<[]>((resolve) => {
    release = resolve;
  });
  const search = createSessionSearch({
    home: () => home,
    codexNames: async () => new Map(),
    desktop,
    indexed: () => waiting,
  });
  try {
    const result = await search.progress(
      "antigravity",
      10,
      { desktopOnly: true, project: () => undefined },
      "local",
      () => [],
    );
    expect(result).toMatchObject({ sessions: [{ id, application: "antigravity" }], more: "full" });
    expect((await search.lookup("agy:" + id))[0]?.id).toBe(id);
  } finally {
    release([]);
  }
});
