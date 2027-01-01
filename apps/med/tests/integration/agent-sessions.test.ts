import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import {
  createClaudeTranscriptReader,
  readClaudeTranscript,
} from "../../src/shared/agent-session-claude";
import { createCodexRolloutReader, readCodexRollout } from "../../src/shared/agent-session-codex";
import { createSessionStore, type SessionItem } from "../../src/web/data/session-store";

const fixture = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const claude = fixture("../../src/web/components/elements/session-fixture.jsonl");

function thread(events: Parameters<ReturnType<typeof createSessionStore>["applyAll"]>[0]) {
  const store = createSessionStore();
  store.applyAll(events);
  return store.getSnapshot();
}
const tools = (items: SessionItem[]) => items.filter((item) => item.kind === "tool");
const text = (item: SessionItem | undefined) =>
  item?.kind === "agent"
    ? item.text
    : item?.kind === "user" && item.content[0]?.type === "text"
      ? item.content[0].text
      : "";

describe("Claude Code transcripts", () => {
  test("a recorded session becomes a thread of messages, tool calls, and diffs", () => {
    const session = thread(readClaudeTranscript(claude));
    expect(text(session.items[0])).toMatch(/^The weekly summary prints raw milliseconds/);
    expect(text(session.items.at(-1))).toMatch(/^The weekly summary now shows best times/);
    expect(session.toolCalls).toBe(13);
    // Reminders and tool lists that the agent read do not show.
    expect(JSON.stringify(session.items)).not.toContain("system-reminder");

    const calls = tools(session.items);
    const missing = calls.filter((item) => item.kind === "tool" && item.call.status === "failed");
    expect(missing.map((item) => item.kind === "tool" && item.call.title)).toEqual([
      "Find **/*",
      "Search “\\b(ms|millis|milliseconds|duration)\\b”",
    ]);
    const write = calls.find(
      (item) => item.kind === "tool" && item.call.title === "Write src/duration.ts",
    );
    expect(write?.kind === "tool" && write.call.content[0]).toMatchObject({
      type: "diff",
      oldText: null,
      newText: expect.stringContaining("export function formatDuration(ms: number): string"),
    });
    const edit = calls.find(
      (item) => item.kind === "tool" && item.call.title === "Edit src/summary.ts",
    );
    expect(edit?.kind === "tool" && edit.call.content).toEqual([
      expect.objectContaining({ type: "diff", _meta: { med: { excerpt: true } } }),
    ]);
  });

  test("a reply that ends Claude's turn says so; commentary before a tool call does not", () => {
    const line = (uuid: string, stop: string, value: string) =>
      JSON.stringify({
        type: "assistant",
        uuid,
        timestamp: "2026-10-13T09:00:00.000Z",
        message: { role: "assistant", stop_reason: stop, content: [{ type: "text", text: value }] },
      });
    const session = thread(
      readClaudeTranscript(
        [line("a", "tool_use", "I'll start the server."), line("b", "end_turn", "It runs.")].join(
          "\n",
        ),
      ),
    );
    expect(session.items).toMatchObject([
      { kind: "agent", text: "I'll start the server." },
      { kind: "agent", text: "It runs.", endsTurn: true },
    ]);
    expect(session.items[0]).not.toHaveProperty("endsTurn");
  });

  test("reading a growing transcript line by line gives the same thread", () => {
    const reader = createClaudeTranscriptReader();
    const store = createSessionStore();
    const idle: boolean[] = [];
    for (const line of claude.split("\n")) {
      for (const event of reader.line(line)) store.apply(event);
      idle.push(reader.idle());
    }
    expect(store.getSnapshot()).toEqual(thread(readClaudeTranscript(claude)));
    // The subagent works from its prompt until its report ends the turn.
    expect(idle.indexOf(true, 1)).toBe(claude.trim().split("\n").length - 2);
  });

  test("a tail that starts on a line with no time starts at its first dated update", () => {
    const dated = claude.split("\n").filter((line) => line.includes('"type":"assistant"'));
    const lines = [
      JSON.stringify({ type: "custom-title", customTitle: "Search filters" }),
      ...dated,
    ];
    const reader = createClaudeTranscriptReader();
    const store = createSessionStore();
    for (const line of lines) for (const event of reader.line(line)) store.apply(event);
    expect(store.getSnapshot().startedAt).toBe(Date.parse(JSON.parse(dated[0]!).timestamp));
  });

  test("background work, subagents, plans, and compaction attach to their calls", () => {
    const at = (second: number) => `2026-10-10T09:00:${String(second).padStart(2, "0")}.000Z`;
    const lines = [
      {
        type: "user",
        timestamp: at(0),
        message: { role: "user", content: "Start the server and check the parser." },
      },
      {
        type: "assistant",
        timestamp: at(1),
        uuid: "a1",
        message: {
          id: "m1",
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "plan",
              name: "TodoWrite",
              input: {
                todos: [
                  { content: "Start the server", status: "in_progress" },
                  { content: "Check the parser", status: "pending" },
                ],
              },
            },
          ],
        },
      },
      {
        type: "assistant",
        timestamp: at(2),
        uuid: "a2",
        message: {
          id: "m2",
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "server",
              name: "Bash",
              input: {
                command: "bun run dev",
                description: "Start the dev server",
                run_in_background: true,
              },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: at(2),
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "server",
              content: "Command running in background with ID: b1",
            },
          ],
        },
        toolUseResult: { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b1" },
      },
      {
        type: "assistant",
        timestamp: at(3),
        uuid: "a3",
        message: {
          id: "m3",
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "agent",
              name: "Agent",
              input: { description: "Check the parser", prompt: "…", run_in_background: true },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: at(3),
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "agent", content: "Async agent launched" }],
        },
        toolUseResult: { isAsync: true, status: "async_launched", agentId: "s1" },
      },
      { type: "system", subtype: "api_error", timestamp: at(4), retryAttempt: 1, maxRetries: 10 },
      {
        type: "user",
        timestamp: at(9),
        message: {
          role: "user",
          content:
            "<task-notification>\n<task-id>b1</task-id>\n<status>failed</status>\n<summary>Port 5173 is in use</summary>\n</task-notification>",
        },
      },
      {
        type: "assistant",
        timestamp: at(9),
        uuid: "a4",
        message: {
          id: "m4",
          role: "assistant",
          content: [{ type: "tool_use", id: "stop", name: "TaskStop", input: { task_id: "s1" } }],
        },
      },
      { type: "system", subtype: "compact_boundary", timestamp: at(10), uuid: "c1" },
      {
        type: "user",
        timestamp: at(10),
        isCompactSummary: true,
        message: {
          role: "user",
          content: "The server failed; the parser check runs in a subagent.",
        },
      },
    ];
    const reader = createClaudeTranscriptReader();
    const events = lines.flatMap((line) => reader.line(JSON.stringify(line)));
    // The subagent's own transcript reads into the call that started it.
    const agent = reader.subagentOf("agent");
    expect(agent).toBe("s1");
    const nested = readClaudeTranscript(
      JSON.stringify({
        type: "assistant",
        timestamp: at(6),
        uuid: "n1",
        message: {
          id: "n1",
          role: "assistant",
          content: [{ type: "text", text: "The parser handles empty input." }],
        },
      }),
      { parentToolCallId: "agent" },
    );
    const session = thread([...events, ...nested].sort((a, b) => a.at - b.at));

    expect(session.plan).toEqual([
      { content: "Start the server", priority: "medium", status: "in_progress" },
      { content: "Check the parser", priority: "medium", status: "pending" },
    ]);
    const server = session.items.find((item) => item.id === "server");
    expect(server?.kind === "tool" && server.call).toMatchObject({
      status: "failed",
      background: { id: "b1", kind: "shell" },
      content: [{ type: "content", content: { type: "text", text: "Port 5173 is in use" } }],
    });
    // A stopped background agent ends without a notification.
    const subagent = session.items.find((item) => item.id === "agent");
    expect(subagent?.kind === "tool" && subagent.call.status).toBe("completed");
    expect(subagent?.kind === "tool" && subagent.items.map(text)).toEqual([
      "The parser handles empty input.",
    ]);
    expect(
      session.items
        .filter((item) => item.kind === "notice")
        .map((item) => item.kind === "notice" && item.title),
    ).toEqual(["The API returned an error"]);
    expect(session.items.at(-1)).toMatchObject({
      kind: "compaction",
      summary: "The server failed; the parser check runs in a subagent.",
    });
  });

  test("a task that ends during a turn ends its call, also when the call is on an earlier page", () => {
    const at = (second: number) => `2026-10-10T09:00:${String(second).padStart(2, "0")}.000Z`;
    const call = [
      {
        type: "assistant",
        timestamp: at(1),
        uuid: "a1",
        message: {
          id: "m1",
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "tests",
              name: "Bash",
              input: { command: "bun test", description: "Run the tests", run_in_background: true },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: at(1),
        message: {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "tests", content: "Running in background: b2" },
          ],
        },
        toolUseResult: { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b2" },
      },
    ];
    // Claude Code queues a notification that comes during a turn.
    const notification = {
      type: "attachment",
      timestamp: at(5),
      attachment: {
        type: "queued_command",
        commandMode: "task-notification",
        prompt:
          "<task-notification>\n<task-id>b2</task-id>\n<tool-use-id>tests</tool-use-id>\n<status>completed</status>\n<summary>The tests passed</summary>\n</task-notification>",
      },
    };
    const read = (lines: object[]) => {
      const reader = createClaudeTranscriptReader();
      return lines.flatMap((line) => reader.line(JSON.stringify(line)));
    };
    const status = (items: SessionItem[]) => {
      const item = items.find((entry) => entry.id === "tests");
      return item?.kind === "tool" && item.call.status;
    };

    // A status line names only the task.
    const ended = {
      type: "attachment",
      timestamp: at(5),
      attachment: { type: "task_status", taskId: "b2", status: "completed" },
    };
    for (const end of [notification, ended]) {
      const whole = thread(read([...call, end]));
      expect(status(whole.items)).toBe("completed");
      expect(whole.items.filter((item) => item.kind === "user")).toEqual([]);

      // The tail holds the end; an earlier page brings the call.
      const store = createSessionStore();
      store.applyAll(read([end]));
      store.prepend(read(call));
      expect(status(store.getSnapshot().items)).toBe("completed");
    }
  });
});

describe("Codex rollouts", () => {
  test("a tail without task_started shows public progress once until the final reply", () => {
    const reader = createCodexRolloutReader();
    const line = (type: string, payload: object) => reader.line(JSON.stringify({ type, payload }));
    const event = (message: string, phase?: string) =>
      line("event_msg", { type: "agent_message", message, phase });
    const reply = (text: string, phase: string) =>
      line("response_item", {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
        phase,
      });
    const events = [
      ...reply("Reading the tide tables", "commentary"),
      ...event("Reading the tide tables"),
      ...event("Checking the gauges"),
      ...reply("Checking the gauges", "commentary"),
      ...event("Done", "commentary"),
    ];
    expect(reader.idle()).toBe(false);
    events.push(
      ...line("response_item", {
        type: "reasoning",
        encrypted_content: "not for display",
        content: [{ text: "hidden" }],
      }),
    );
    events.push(...reply("Done", "final_answer"));
    expect(reader.idle()).toBe(true);
    events.push(...line("event_msg", { type: "task_complete", turn_id: "tide" }));
    const session = thread(events);
    expect(
      session.items
        .filter((i) => i.kind === "agent")
        .map((i) => [i.text, i.commentary, i.completedTurnId]),
    ).toEqual([
      ["Reading the tide tables", true, undefined],
      ["Checking the gauges", true, undefined],
      ["Done", true, undefined],
      ["Done", undefined, "tide"],
    ]);
    expect(JSON.stringify(session)).not.toMatch(/hidden|not for display/);
  });
  test("a tail starting on a command runs until stopped, ignoring late output", () => {
    const reader = createCodexRolloutReader();
    const command = JSON.stringify({
      type: "response_item",
      payload: { type: "function_call", call_id: "id", name: "shell", arguments: "{}" },
    });
    reader.line(command);
    expect(reader.idle()).toBe(false);
    reader.line(JSON.stringify({ type: "event_msg", payload: { type: "turn_aborted" } }));
    reader.line(
      JSON.stringify({
        type: "response_item",
        payload: { type: "function_call_output", call_id: "id", output: "done" },
      }),
    );
    expect(reader.idle()).toBe(true);
  });

  test("a rollout becomes the same kind of thread", () => {
    const session = thread(readCodexRollout(fixture("../fixtures/sessions/codex-rollout.jsonl")));
    // Codex repeats messages as events and adds its environment as a user message.
    expect(session.items.filter((item) => item.kind === "user").map(text)).toEqual([
      "The weekly summary prints raw milliseconds. Add formatDuration(ms) and use it in summarize().",
    ]);
    expect(session.items.filter((item) => item.kind === "agent")).toHaveLength(1);
    expect(session.plan.map((entry) => entry.status)).toEqual([
      "in_progress",
      "pending",
      "pending",
    ]);
    expect(session.usage).toEqual({ size: 272000, used: 18000 });

    const calls = tools(session.items).map((item) => item.kind === "tool" && item.call);
    expect(calls.map((call) => call && [call.kind, call.status, call.title])).toEqual([
      ["search", "completed", "rg -n bestTimeMs src"],
      ["read", "completed", "sed -n '1,20p' src/summary.ts"],
      ["edit", "completed", "Edit 2 files"],
      ["execute", "failed", "bun test"],
    ]);
    expect(calls[2] && calls[2].content).toEqual([
      expect.objectContaining({ path: "src/duration.ts", oldText: null }),
      expect.objectContaining({
        path: "src/summary.ts",
        oldText: expect.stringContaining("${trail.bestTimeMs} ms"),
        newText: expect.stringContaining('import { formatDuration } from "./duration";'),
      }),
    ]);
    expect(calls[3] && calls[3].content).toEqual([
      {
        type: "content",
        content: { type: "text", text: "✗ summarizes each trail\n1 fail, 2 pass" },
      },
    ]);
  });

  test("Codex Desktop's tool programs become searches, edits, and commands", () => {
    const at = (second: number) => `2026-10-10T09:00:${String(second).padStart(2, "0")}.000Z`;
    const item = (second: number, payload: unknown) => ({
      timestamp: at(second),
      type: "response_item",
      payload,
    });
    // Codex Desktop writes each output as parts: a status, then one JSON result per tool call.
    const parts = (...texts: string[]) => texts.map((text) => ({ type: "input_text", text }));
    const patch = [
      "*** Begin Patch",
      "*** Update File: src/summary.ts",
      "@@",
      "-  return `${trail.bestTimeMs} ms`;",
      "+  return formatDuration(trail.bestTimeMs);",
      "*** End Patch",
    ].join("\n");
    const lines = [
      { timestamp: at(0), type: "session_meta", payload: { id: "s1", cwd: "/work/trail-notes" } },
      { timestamp: at(0), type: "event_msg", payload: { type: "task_started" } },
      item(0, {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "Show durations as minutes." }],
      }),
      item(1, {
        type: "custom_tool_call",
        call_id: "find",
        name: "exec",
        input:
          'const found = await tools.exec_command({ cmd: "rg -n bestTimeMs src" });\ntext(found);',
      }),
      item(2, {
        type: "custom_tool_call_output",
        call_id: "find",
        output: parts(
          "Script completed\nWall time 0.1 seconds\nOutput:\n",
          JSON.stringify({ chunk_id: "a1", exit_code: 0, output: "src/summary.ts:5:  return\n" }),
          "{}",
        ),
      }),
      item(3, {
        type: "custom_tool_call",
        call_id: "patch",
        name: "exec",
        input: `await tools.apply_patch(${JSON.stringify(patch)});\nconst check = await tools.exec_command({ cmd: "bun test" });\ntext(check);`,
      }),
      item(5, {
        type: "custom_tool_call_output",
        call_id: "patch",
        output: parts(
          "Script completed\nWall time 1.2 seconds\nOutput:\n",
          JSON.stringify({
            status: "fulfilled",
            value: "Success. Updated the following files:\nM src/summary.ts\n",
          }),
          JSON.stringify({ chunk_id: "b2", exit_code: 0, output: "3 pass\n" }),
        ),
      }),
      item(6, {
        type: "custom_tool_call",
        call_id: "lint",
        name: "exec",
        input: 'await tools.exec_command({ cmd: "bun run lint" });',
      }),
      item(7, {
        type: "custom_tool_call_output",
        call_id: "lint",
        output: parts(
          "Script failed\nWall time 0.0 seconds\nOutput:\n",
          JSON.stringify({ status: "rejected", reason: "exec_command failed: sandbox denied" }),
        ),
      }),
      item(8, {
        type: "function_call",
        call_id: "look",
        name: "screenshot",
        namespace: "mcp__computer_use",
        arguments: JSON.stringify({ title: "Look at the summary page" }),
      }),
      item(9, {
        type: "function_call",
        call_id: "wait",
        name: "sleep",
        namespace: "clock",
        arguments: "{}",
      }),
      item(10, { type: "compaction", id: "c1" }),
      { timestamp: at(11), type: "event_msg", payload: { type: "task_complete" } },
    ];
    const reader = createCodexRolloutReader();
    const idle: boolean[] = [];
    const events = lines.flatMap((line) => {
      const read = reader.line(JSON.stringify(line));
      idle.push(reader.idle());
      return read;
    });
    expect(idle.indexOf(false)).toBe(1);
    expect(idle.at(-1)).toBe(true);

    const session = thread(events);
    const calls = tools(session.items).map((entry) => entry.kind === "tool" && entry.call);
    expect(calls.map((call) => call && [call.kind, call.status, call.title])).toEqual([
      ["search", "completed", "rg -n bestTimeMs src"],
      ["edit", "completed", "Edit src/summary.ts"],
      ["execute", "failed", "bun run lint"],
      ["other", "in_progress", "Look at the summary page"],
      ["other", "in_progress", "sleep · clock"],
    ]);
    const output = (call: (typeof calls)[number]) =>
      call &&
      call.content.flatMap((part) =>
        part.type === "content" && part.content.type === "text" ? [part.content.text] : [],
      );
    expect(output(calls[0])).toEqual(["src/summary.ts:5:  return"]);
    // The patch shows as a diff; the program's command and its output stay with it.
    expect(calls[1] && calls[1].rawInput).toEqual({ command: "bun test" });
    expect(calls[1] && calls[1].content[0]).toMatchObject({
      type: "diff",
      path: "src/summary.ts",
      newText: expect.stringContaining("formatDuration(trail.bestTimeMs)"),
    });
    expect(output(calls[1])).toEqual(["3 pass"]);
    expect(output(calls[2])).toEqual(["exec_command failed: sandbox denied"]);
    expect(session.items.at(-1)).toMatchObject({ kind: "compaction" });
  });
});
