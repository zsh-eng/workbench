import { expect, test } from "vite-plus/test";
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readTranscriptPage, transcriptTurns } from "../../src/host/agent-transcripts";
import type { SessionEvent } from "../../src/shared/agent-session";
import { readEnough, readTurns, threadText, transcriptEvents } from "../../src/host/thread-read";

const at = Date.UTC(2026, 10, 25, 6, 0);
let next = 0;
const event = (update: Record<string, unknown>): SessionEvent =>
  ({ at: at + next++ * 60_000, update }) as unknown as SessionEvent;
const prompt = (text: string) =>
  event({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });
const reply = (text: string, messageId?: string) =>
  event({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } });
const tool = (title: string, meta?: unknown) =>
  event({ sessionUpdate: "tool_call", toolCallId: title, title, ...(meta ? { _meta: meta } : {}) });

test("a thread reads as turns: the prompt, its tools, and its replies, without machine text or subagents", () => {
  const turns = readTurns([
    prompt("<system-reminder>Not the user's.</system-reminder>"),
    prompt("Explain the tides."),
    prompt("And the moon."),
    tool("Read README.md"),
    tool("Grep moon", { med: { parentToolCallId: "Task" } }),
    reply("The tide ", "m1"),
    reply("follows the moon.", "m1"),
    event({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Hmm." } }),
    reply("Done.", "m2"),
    prompt("<quote>follows the moon</quote> Why?"),
    event({ sessionUpdate: "compaction_update", status: "completed" }),
  ]);
  expect(
    turns.map(({ prompt, replies, tools, compacted }) => ({ prompt, replies, tools, compacted })),
  ).toEqual([
    {
      prompt: "Explain the tides.\n\nAnd the moon.",
      replies: ["The tide follows the moon.", "Done."],
      tools: ["Read README.md"],
      compacted: false,
    },
    { prompt: "<quote>follows the moon</quote> Why?", replies: [], tools: [], compacted: true },
  ]);
});

test("the text says what it left out and how to read more", () => {
  const turns = Array.from({ length: 3 }, (_, index) => ({
    at,
    prompt: `Prompt ${index + 1}`,
    replies: [index === 0 ? "x".repeat(45_000) : `Reply ${index + 1}`],
    tools: Array.from({ length: index === 2 ? 14 : 0 }, (_, tool) => `Tool ${tool + 1}`),
    compacted: false,
  }));
  const thread = { title: "Tides", agent: "Codex", cwd: "/repo", command: "med thread read t1" };
  const text = threadText(turns, thread);
  // The first turn is past the budget: the newest two fit.
  expect(text.split("\n\n").slice(0, 2)).toEqual([
    "# Tides",
    "A Codex session in /repo: its last 2 turns. `med thread read t1 --all` prints every turn, and `--last <n>` the last n.",
  ]);
  expect(text).not.toContain("Prompt 1");
  expect(text).toContain("Tools: Tool 1 · Tool 2");
  expect(text).toContain("Tool 12 · and 2 more");
  expect(threadText(turns, thread, { all: true })).toContain("A Codex session in /repo, 3 turns.");
  expect(threadText(turns, thread, { last: 1 })).toContain("its last 1 turn.");
  // Turns from a transcript's end that did not reach its start say so too.
  expect(threadText(turns.slice(1), thread, { all: true }, false)).toContain("its last 2 turns.");
  expect(threadText([], thread)).toContain("It has no prompts yet.");
});

test("a transcript's end is enough once it holds a turn more than the text prints", () => {
  const events = [prompt("One"), reply("A"), prompt("Two"), reply("B")];
  expect(readEnough(events, { last: 1 })).toBe(true);
  expect(readEnough(events, { last: 2 })).toBe(false);
  expect(readEnough(events, { all: true })).toBe(false);
  expect(readEnough(events, {})).toBe(false);
  // A large, possibly incomplete prompt alone does not establish a turn boundary.
  const huge = prompt("多".repeat(45_000));
  expect(readEnough([huge], {})).toBe(false);
  expect(readEnough([...events, huge], {})).toBe(true);
});

const timestamp = new Date(at).toISOString();
const lines = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";

test.each(["claude", "codex", "pi"] as const)(
  "a short %s read leaves earlier history alone and grows for a long turn",
  async (agent) => {
    const root = await mkdtemp(join(tmpdir(), "med-thread-read-"));
    try {
      const path = join(root, "session.jsonl");
      const session = { agent, id: "example" };
      const message = (role: "user" | "assistant", value: string) => {
        const content = [{ type: "text", text: value }];
        if (agent === "codex")
          return {
            timestamp,
            type: "response_item",
            payload: {
              type: "message",
              role,
              content: [{ type: role === "user" ? "input_text" : "output_text", text: value }],
            },
          };
        return { timestamp, type: agent === "pi" ? "message" : role, message: { role, content } };
      };
      const row = (index: number) => [
        message("user", `Tide ${index}`),
        message("assistant", `Reply ${index} 🌕`),
      ];
      const records = [
        ...row(1),
        message("user", "Large turn"),
        message("assistant", "high tide ".repeat(38_000)),
        ...row(3),
        ...row(4),
      ];
      await writeFile(path, lines(records));

      const full = readTurns((await readTranscriptPage(session, path, Infinity)).events);
      expect(full.map((turn) => turn.prompt)).toEqual(["Tide 1", "Large turn", "Tide 3", "Tide 4"]);
      const short = await transcriptEvents(session, path, { last: 1 });
      expect(short.complete).toBe(false);
      expect(readTurns(short.events)).toEqual(full.slice(-2));
      for (const choice of [{ last: 3 }, { all: true }]) {
        const read = await transcriptEvents(session, path, choice);
        expect(read.complete).toBe(true);
        expect(readTurns(read.events)).toEqual(full);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("the browser opens a child transcript while the CLI keeps only the parent and tool title", async () => {
  const root = await mkdtemp(join(tmpdir(), "med-thread-child-"));
  try {
    const session = { agent: "claude" as const, id: "sample" };
    const path = join(root, session.id + ".jsonl");
    const assistant = (content: unknown[]) => ({
      type: "assistant",
      timestamp,
      message: { role: "assistant", content },
    });
    const reply = (text: string) => assistant([{ type: "text", text }]);
    await writeFile(
      path,
      lines([
        { type: "user", timestamp, message: { role: "user", content: "When can we sail?" } },
        assistant([
          {
            type: "tool_use",
            id: "call",
            name: "Agent",
            input: { description: "Check tide tables" },
          },
        ]),
        {
          type: "user",
          timestamp,
          toolUseResult: { agentId: "tide" },
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "call", content: "raw tool data" }],
          },
        },
        reply("This evening."),
      ]),
    );
    const folder = join(root, session.id, "subagents");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "agent-tide.jsonl"), lines([reply("Child scratch.")]));
    const page = await readTranscriptPage(session, path, Infinity);
    expect(page.events.some((e) => e.update._meta?.med?.parentToolCallId === "call")).toBe(true);
    const { events } = await transcriptEvents(session, path, { all: true });
    expect(readTurns(events)).toEqual(readTurns(page.events));
    expect(events.map((e) => e.update.sessionUpdate)).toEqual([
      "user_message_chunk",
      "tool_call",
      "agent_message_chunk",
    ]);
    expect(events[1]!.update).not.toHaveProperty("rawInput");
    expect(JSON.stringify(events)).not.toContain("raw tool data");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a Codex prompt is indexed once, at the message byte offset, as a rollout grows or is replaced", async () => {
  const root = await mkdtemp(join(tmpdir(), "med-prompts-"));
  const path = join(root, "rollout.jsonl");
  const read = () => transcriptTurns({ agent: "codex", id: "sample" }, path);
  const pair = (text: string) =>
    lines([
      {
        timestamp,
        type: "response_item",
        payload: { type: "message", role: "user", content: [{ type: "input_text", text }] },
      },
      {
        timestamp,
        type: "event_msg",
        payload: { type: "user_message", message: text, kind: "plain" },
      },
    ]);
  try {
    const preface = lines([{ timestamp, type: "session_meta", payload: { cwd: "/月/🌕" } }]);
    const first = preface + pair("Opening prompt");
    await writeFile(path, first);
    const initial = await read();
    expect(initial).toEqual([{ offset: Buffer.byteLength(preface), at, text: "Opening prompt" }]);
    const next = pair("A new question");
    await appendFile(path, next.slice(0, 15));
    expect(await read()).toEqual(initial);
    await appendFile(path, next.slice(15));
    const expected = [...initial, { offset: Buffer.byteLength(first), at, text: "A new question" }];
    const indexes = await Promise.all([read(), read(), read()]);
    for (const index of indexes) expect(index).toEqual(expected);
    expect(initial).toHaveLength(1);
    const replacement = join(root, "replacement.jsonl");
    await writeFile(replacement, preface + pair("First question") + pair("Last question."));
    await rename(replacement, path);
    expect((await read()).map((turn) => turn.text)).toEqual(["First question", "Last question."]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
