// A synthetic agent reads a long session through the built CLI and host.
// Run from the root after build:med, with a free port:
// bun run heavy node apps/med/scripts/perf/thread-read.mjs 6631
// Optionally pass a built dist/cli.js from a second checkout, then a
// packaged med executable to time fresh process launches against that host.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { buildWorld } from "../explorations/world.mjs";
import { makeGitShim, startHost } from "./host.mjs";

const turns = 1200;
const children = 3;
const lastPrompt = `Check tide table ${turns}.`;

/** Include large tool outputs and subagent transcripts, which the CLI
 * omits from its text. The browser still needs both. */
async function populate({ id, path, cwd }, delegate) {
  const records = [];
  let time = Date.now() - 30000;
  const add = (role, content, extra = {}) =>
    records.push(
      JSON.stringify({
        type: role,
        cwd,
        sessionId: id,
        uuid: `row-${time}`,
        timestamp: new Date(time++).toISOString(),
        message: { role, content },
        ...extra,
      }),
    );
  const text = (value) => [{ type: "text", text: value }];
  const detail = "09:35 high water, 2.2 m. ".repeat(365);
  for (let n = 1; n <= turns; n++) {
    add("user", `Check tide table ${n}.`);
    const task = delegate && n > turns - children;
    const call = `tool-${n}`;
    add("assistant", [
      {
        type: "tool_use",
        id: call,
        name: task ? "Agent" : "Bash",
        input: task ? { description: "Check times" } : { command: "cat table.txt" },
      },
    ]);
    add(
      "user",
      [{ type: "tool_result", tool_use_id: call, content: detail }],
      task ? { toolUseResult: { agentId: call } } : {},
    );
    add("assistant", text(`Table ${n}. ${"The harbour is open. ".repeat(25)}`));
  }
  await appendFile(path, records.join("\n") + "\n");
  if (delegate) {
    const subs = join(dirname(path), id, "subagents");
    await mkdir(subs, { recursive: true });
    const child =
      JSON.stringify({
        type: "assistant",
        timestamp: new Date(time).toISOString(),
        message: { role: "assistant", content: text("Child scratch. ".repeat(1024)) },
      }) + "\n";
    for (let n = turns - children + 1; n <= turns; n++)
      await writeFile(join(subs, `agent-tool-${n}.jsonl`), child.repeat(144));
  }
}

async function measure(label, fn, runs = 15) {
  const ms = [];
  for (let i = 0; i < runs + 2; i++) {
    const start = performance.now();
    await fn();
    ms.push(+(performance.now() - start).toFixed(2));
  }
  const sorted = ms.slice(2).sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      label,
      first: ms[0],
      median: sorted[Math.floor(runs / 2)],
      p95: sorted[Math.ceil(0.95 * runs) - 1],
      ms,
    }),
  );
}

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("Pass a free port above 1023.");
const root = await mkdtemp(join(tmpdir(), "med-thread-reads-"));
let host;
try {
  const world = await buildWorld(join(root, "world"));
  const { model, glossary, feet } = world.sessions;
  // Older Codex sessions have to be found even when the user's archive is
  // well outside the session discovery window. Model a year of day folders.
  const codex = join(world.home, ".codex");
  const archived = join(codex, "archived_sessions");
  await mkdir(archived, { recursive: true });
  const path = join(archived, basename(feet.path));
  await rename(feet.path, path);
  for (let day = 0; day < 365; day++) {
    const date = new Date(Date.now() - day * 86400000).toISOString().slice(0, 10);
    await mkdir(join(codex, "sessions", ...date.split("-")), { recursive: true });
  }
  await populate(model, false);
  await populate(glossary, true);
  const cli = process.argv[3]
    ? resolve(process.argv[3])
    : join(import.meta.dirname, "../../dist/cli.js");
  const shim = await makeGitShim(root, world.env.PATH);
  host = await startHost({
    cli,
    port,
    state: world.state,
    shim,
    gitLog: join(root, "git.log"),
    env: world.env,
  });
  host.cli(["add", world.repo]);
  host.cli(["thread", "adopt", feet.id]);
  const get = async (id, route) => {
    const response = await fetch(host.origin + "/api/sessions/" + id + "/" + route, {
      headers: { authorization: "Bearer " + host.token },
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  await measure("archived Codex path", async () => {
    const data = await get("codex-" + feet.id, "transcript");
    assert.equal(data.path, path);
  });
  const { turns: prompts } = await get("codex-" + feet.id, "turns");
  console.log(JSON.stringify({ codexPrompts: prompts.length }));
  for (const session of [model, glossary]) {
    const id = "claude-" + session.id;
    host.cli(["thread", "adopt", session.id]);
    console.log(
      JSON.stringify({
        turns,
        children: session === model ? 0 : children,
        bytes: (await stat(session.path)).size,
      }),
    );
    if (session === glossary) {
      const page = await get(id, "page?before=" + (await stat(session.path)).size);
      assert(page.events.some(({ update }) => update._meta?.med?.parentToolCallId));
    }
    for (const path of ["read?last=1", "read", "read?all=1"]) {
      let reference;
      await measure(
        path,
        async () => {
          const { text } = await get(id, path);
          assert(text.includes(lastPrompt));
          assert(!text.includes("Child scratch."));
          reference ??= text;
          assert.equal(text, reference);
        },
        path.endsWith("all=1") ? 5 : 15,
      );
    }
    const args = ["thread", "read", id, "--last", "1"];
    await measure("node CLI --last 1", () => assert(host.cli(args).includes(lastPrompt)), 7);
    if (process.argv[4]) {
      const executable = resolve(process.argv[4]);
      await measure(
        "packaged CLI --last 1",
        () => {
          const output = execFileSync(
            executable,
            [...args, "--state-dir", world.state, "--port", String(port)],
            {
              encoding: "utf8",
              env: world.env,
            },
          );
          assert(output.includes(lastPrompt));
        },
        7,
      );
    }
  }
} finally {
  await host?.stop();
  await rm(root, { recursive: true, force: true });
}
