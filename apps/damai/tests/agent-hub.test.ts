import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vite-plus/test";
import { announce, listenForAgents } from "../scripts/agent-ipc";
import { resolveSelection, type PresenceSnapshot, type PresenceView } from "../src/vault/presence";
import { changeText, incomingEdits, mergeEntries, openNote } from "../src/vault/records";
import type { Changes, Entry } from "../src/vault/types";

const cli = fileURLToPath(new URL("../scripts/cli.ts", import.meta.url));
function fixture(prefix = "damai-") {
  const home = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const run = (args: string[], status = 0) => {
    const result = spawnSync("bun", [cli, ...args, "--home", home], {
      encoding: "utf8",
      timeout: 7000,
    });
    expect(result.status, result.stderr).toBe(status);
    return JSON.parse(status ? result.stderr : result.stdout);
  };
  return { home, run };
}

async function connected(prefix?: string) {
  const { home, run } = fixture(prefix);
  const origin = "http://127.0.0.1:5298";
  const token = randomBytes(32).toString("hex");
  const key = join(home, "pair-token");
  writeFileSync(key, token, { mode: 0o600 });
  const child = spawn("bun", [
    cli,
    "serve",
    "--home",
    home,
    "--port",
    "0",
    "--allow-origin",
    origin,
    "--token-file",
    key,
  ]);
  let diagnostics = "";
  child.stderr.on("data", (chunk) => {
    diagnostics += chunk;
  });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
      try {
        await exit;
        expect(child.exitCode, diagnostics).toBe(0);
      } finally {
        clearTimeout(timer);
      }
    }
  };
  onTestFinished(stop);
  const ready = await new Promise<string>((resolve, reject) => {
    child.stdout.once("data", (chunk) => resolve(chunk.toString()));
    child.once("error", reject);
    child.once("exit", () => reject(Error("Hub exited. " + diagnostics)));
  });
  const startup = JSON.parse(ready);
  const { url, hub } = startup;
  const port = new URL(url).port;
  const headers = { Origin: origin, Authorization: "Bearer " + token, "X-Damai-Hub": hub.id };
  const get = (path: string, signal?: AbortSignal) =>
    fetch(url + "/api/" + path, { headers, signal });
  const presence = async (after = ""): Promise<PresenceSnapshot> => {
    const response = await get("presence?after=" + after, AbortSignal.timeout(9000));
    expect(response.status).toBe(200);
    return response.json();
  };
  const note = async () => ((await (await get("changes")).json()) as Changes).items[0];
  const push = async (entry: Entry) => {
    const res = await fetch(url + "/api/changes", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ items: [entry] }),
    });
    expect(res.status).toBe(200);
  };
  return { home, run, get, url, hub, headers, port, presence, note, stop, startup, push };
}

async function readRange(entry: Entry, marker: PresenceView) {
  const writing = await openNote(entry);
  try {
    return resolveSelection(writing, entry.text, marker.selection);
  } finally {
    writing.close();
  }
}

it("wakes authenticated polls for the same session without writing or exposing the note", async () => {
  const { home, run, url, headers, hub, port, presence, note, get, startup } = await connected();
  expect(startup.presence).toBe("available");
  expect((await get("changes")).headers.get("X-Damai-Presence")).toBe("1");
  expect((await fetch(url + "/api/presence")).status).toBe(403);
  expect(
    (await fetch(url + "/api/presence", { headers: { ...headers, "X-Damai-Hub": "other" } }))
      .status,
  ).toBe(409);
  const { id, revision } = run(["new", "Tapes.md", "--text", "Sea🙂bird, a private phrase"]);
  const before = await note();
  const start = await presence();
  expect(start.agents).toEqual([]);
  const wake = presence(start.version);
  const args = ["cursor", id, "--agent", "Bird", "--port", port, "--if-revision", revision];
  const { session, presence: status } = run([...args, "--anchor", "5", "--head", "3"]);
  expect(status).toBe("published");
  const snapshot = await wake;
  expect(snapshot.version).not.toBe(start.version);
  expect(JSON.stringify(snapshot)).not.toContain("private phrase");
  const [marker] = snapshot.agents;
  expect(marker).toMatchObject({ file: id, session, label: "Bird", kind: "cursor" });
  expect(marker.expiresAt - snapshot.now).toBeGreaterThan(15000);
  expect(await readRange(before, marker)).toMatchObject({ anchor: 5, head: 3 });
  expect(run([...args, "--session", session, "--anchor", "0"]).presence).toBe("published");
  const next = await presence(snapshot.version);
  expect(next.agents).toHaveLength(1);
  expect(await readRange(before, next.agents[0])).toMatchObject({ anchor: 0, head: 0 });
  expect(run([...args, "--anchor", "4"], 1).status).toBe(400);
  expect(await note()).toEqual(before);

  run(["append", id, "--text", "!", "--if-revision", revision]);
  expect(run([...args, "--anchor", "0"], 1).status).toBe(409);
  expect(
    await announce(home, Number(port), {
      hub: hub.id,
      file: id,
      session,
      seq: marker.seq,
      label: "Bird",
      kind: "cursor",
      anchor: 0,
      head: 0,
    }),
  ).toBe(false);
  const controller = new AbortController();
  const pending = get("presence?after=" + next.version, controller.signal);
  await note();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
}, 15000);

it("keeps the literal patch and append ranges on repeated text, then expires the edit", async () => {
  const { run, port, presence, note } = await connected();
  const { id, revision } = run(["new", "Coast.md", "--text", "a\nreef\nreef\n"]);
  const before = await note();
  const agent = ["--agent", "Sounder", "--port", port];
  const patch = run([
    "patch",
    id,
    ...agent,
    "--if-revision",
    revision,
    "--find",
    "a\nreef\n",
    "--replace",
    "b\r\n",
  ]);
  expect(patch.presence).toBe("published");
  const patched = await note();
  expect(patched.text).toBe("b\nreef\n");
  expect(await incomingEdits(before, patched)).toEqual([[0, 6, 0, 1]]);
  const first = await presence();
  expect(await readRange(patched, first.agents[0])).toMatchObject({ anchor: 0, head: 1 });

  const append = run([
    "append",
    id,
    ...agent,
    "--session",
    patch.session,
    "--if-revision",
    patch.revision,
    "--text",
    "reef\r\n",
  ]);
  expect(append.presence).toBe("published");
  const second = await presence(first.version);
  expect(second.agents).toHaveLength(1);
  expect(second.agents[0]).toMatchObject({ kind: "edit", file: id, session: patch.session });
  expect(await readRange(await note(), second.agents[0])).toMatchObject({ anchor: 7, head: 12 });
  const expired = await presence(second.version);
  expect(expired.agents).toEqual([]);
  expect(expired.version).not.toBe(second.version);
  expect(run(["read", id]).revision).toBe(append.revision);
}, 18000);

it("preserves an offline insertion and cursor in the unchanged prefix of a literal match", async () => {
  const { run, port, presence, note, push } = await connected();
  const { id, revision } = run(["new", "Shore.md", "--text", "abc xyz"]);
  const before = await note();
  run([
    "cursor",
    id,
    "--agent",
    "Bird",
    "--port",
    port,
    "--if-revision",
    revision,
    "--anchor",
    "1",
  ]);
  const [cursor] = (await presence()).agents;
  const offline = await changeText(before, "ab!c xyz", "offline", Date.now(), [[2, 2, 2, 3]]);
  run(["patch", id, "--if-revision", revision, "--find", "abc xyz", "--replace", "abc uvw"]);
  const patched = await note();
  expect(await incomingEdits(before, patched)).toEqual([[4, 7, 4, 7]]);
  expect(await readRange(patched, cursor)).toMatchObject({ anchor: 1, head: 1 });
  await push(offline);
  const merged = await note();
  expect(merged.text).toBe("ab!c uvw");
  expect((await mergeEntries(offline, patched)).text).toBe(merged.text);
  expect(await readRange(merged, cursor)).toMatchObject({ anchor: 1, head: 1 });
});

it("keeps an internal Unicode passage and excludes repeated text outside the match", async () => {
  const { run, port, presence, note } = await connected();
  const find = "😃 tide 🌊 ebb!";
  const replacement = "🙂 tide 🌊 ebb?";
  const { id, revision } = run(["new", "Bay.md", "--text", "x " + find + " tide 🌊 ebb!"]);
  const before = await note();
  const anchor = before.text.indexOf("🌊") + 2;
  run([
    "cursor",
    id,
    "--agent",
    "Bird",
    "--port",
    port,
    "--if-revision",
    revision,
    "--anchor",
    String(anchor),
  ]);
  const [cursor] = (await presence()).agents;
  run(["patch", id, "--if-revision", revision, "--find", find, "--replace", replacement]);
  const patched = await note();
  const end = 2 + find.length;
  expect(patched.text).toBe("x " + replacement + " tide 🌊 ebb!");
  expect(await incomingEdits(before, patched)).toEqual([
    [2, 4, 2, 4],
    [end - 1, end, end - 1, end],
  ]);
  expect(await readRange(patched, cursor)).toMatchObject({ anchor, head: anchor });
});

it("keeps unchanged paragraphs inside a long match", async () => {
  const { run, note } = await connected();
  const paragraph = "A long stretch of shingle. ".repeat(2000);
  const find = "First\n" + paragraph + "\nLast";
  const replacement = "New\n" + paragraph + "\nEnd";
  const { id, revision } = run(["new", "Beach.md", "--text", find]);
  const before = await note();
  run(["patch", id, "--if-revision", revision, "--find", find, "--replace", replacement]);
  const patched = await note();
  expect(patched.text).toBe(replacement);
  const edits = await incomingEdits(before, patched);
  expect(edits).toHaveLength(2);
  expect(edits![0][1]).toBeLessThanOrEqual(find.indexOf(paragraph));
  expect(edits![1][0]).toBeGreaterThanOrEqual(find.indexOf(paragraph) + paragraph.length);
});

it("rejects a 257th concurrent frontier without invalidating earlier selections", async () => {
  const { run, port, presence, note, push } = await connected();
  const { id } = run(["new", "Cove.md", "--text", "a"]);
  const entry = await note();
  const base = await openNote(entry);
  const merged = await openNote(entry);
  try {
    for (let n = 1; n <= 257; n++) {
      const branch = base.doc.fork();
      const text = branch.getText("markdown");
      try {
        text.insert(0, "x");
        merged.doc.import(branch.export({ mode: "snapshot" }));
      } finally {
        text.free();
        branch.free();
      }
      if (n < 256) continue;
      expect(merged.doc.frontiers()).toHaveLength(n);
      await push({
        ...entry,
        text: merged.text.toString(),
        editedAt: { n, actor: "peer" },
        snapshot: Buffer.from(merged.doc.export({ mode: "snapshot" })).toString("base64"),
      });
      const { revision } = run(["read", id]);
      const args = [
        "cursor",
        id,
        "--agent",
        "Bird",
        "--port",
        port,
        "--if-revision",
        revision,
        "--anchor",
        "0",
      ];
      if (n === 256) expect(run(args).presence).toBe("published");
      else expect(run(args, 1).status).toBe(503);
      const { agents } = await presence();
      expect(agents).toHaveLength(1);
      expect(agents[0].selection.frontiers).toHaveLength(256);
    }
  } finally {
    base.close();
    merged.close();
  }
});

it("keeps full-text patch anchors separate from a second agent and closes an outstanding poll", async () => {
  const { home, run, port, get, presence, note, stop } = await connected();
  const { id, revision } = run(["new", "First light.md", "--text", "one two three"]);
  const args = ["--agent", "Reader", "--port", port];
  const first = run(["cursor", id, ...args, "--if-revision", revision, "--anchor", "4"]);
  const second = run(["patch", id, ...args, "--if-revision", revision, "--text", "one two three!"]);
  expect(second.presence).toBe("published");
  expect(first.session).not.toBe(second.session);
  const snapshot = await presence();
  expect(snapshot.agents).toHaveLength(2);
  const entry = await note();
  expect(await readRange(entry, snapshot.agents[0])).toMatchObject({ anchor: 4, head: 4 });
  expect(await readRange(entry, snapshot.agents[1])).toMatchObject({ anchor: 13, head: 14 });
  const pending = get("presence?after=" + snapshot.version, AbortSignal.timeout(3000)).catch(
    () => undefined,
  );
  await note();
  await stop();
  await pending;
  expect(existsSync(join(home, ".agent-" + port))).toBe(false);
});

it("preserves a different file placed at the socket path during the session", async () => {
  const { home, port, stop, get } = await connected();
  const path = join(home, ".agent-" + port);
  const stalePort = port === "4277" ? 4278 : 4277;
  const stale = join(home, ".agent-" + stalePort);
  renameSync(path, stale);
  writeFileSync(path, "replacement");
  expect((await get("changes")).headers.has("X-Damai-Presence")).toBe(false);
  expect((await get("presence")).status).toBe(503);
  await stop();
  expect(readFileSync(path, "utf8")).toBe("replacement");
  expect(listenForAgents(home, stalePort, async () => true)).toBeUndefined();
  expect(existsSync(stale)).toBe(true);
});

it("keeps sync available without advertising a disabled local socket", async () => {
  const { startup, get } = await connected("水".repeat(36));
  expect(startup.presence).toBe("unavailable");
  expect(startup.presenceHint).toContain("104 bytes");
  const changes = await get("changes");
  expect(changes.status).toBe(200);
  expect(changes.headers.has("X-Damai-Presence")).toBe(false);
  expect((await get("presence")).status).toBe(503);
});

it("leaves occupied socket paths alone and never fails a committed edit when the hub is absent", () => {
  const { home, run } = fixture();
  const path = join(home, ".agent-4277");
  writeFileSync(path, "existing file");
  expect(listenForAgents(home, 4277, async () => true)).toBeUndefined();
  expect(listenForAgents(join(home, "水".repeat(40)), 4277, async () => true)).toBeUndefined();
  const { id, revision } = run(["new", "Off.md", "--text", "night"]);
  const args = ["append", id, "--if-revision", revision, "--text", " sky"];
  expect(run([...args, "--agent", "Sky", "--session", "bad"], 1).status).toBe(400);
  const result = run([...args, "--agent", "Sky"]);
  expect(result.presence).toBe("unavailable");
  expect(result.presenceHint).toContain("different --port");
  expect(run(["read", id]).text).toBe("night sky");
  expect(
    run(["cursor", id, "--if-revision", result.revision, "--agent", "Sky", "--anchor", "0"], 1)
      .status,
  ).toBe(503);
  expect(readFileSync(path, "utf8")).toBe("existing file");
});
