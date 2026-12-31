import { afterEach, expect, test, vi } from "vite-plus/test";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ownedSettingSchema, type OwnedState } from "../../src/shared/owned-session";
import { formatEntry, parseEntry } from "../../src/host/holder-log";
import { cleanup, fixture } from "./owned-fixture";

afterEach(cleanup);

const effort = (state: OwnedState) =>
  ownedSettingSchema.parse(state.settings.find((setting) => setting.id === "effort"));

async function codex(
  feature: { configured?: boolean; fail?: boolean; silent?: boolean; completeFirst?: boolean } = {},
) {
  const { home, stateDir, start, restart, api } = await fixture();
  await writeFile(join(home, "codex-feature.json"), JSON.stringify(feature));
  const session = await start("codex", { model: "gpt-6-luna", effort: "high" });
  const log = async (method: string) =>
    (await readFile(join(home, "codex-turns.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((message) => message.method === method)
      .map((message) => message.params);
  const latch = join(home, "codex-hold");
  return {
    session,
    restart,
    log,
    holders: join(stateDir, "agents"),
    send: () => session.act({ action: "prompt", text: "Test." }),
    // In the recording a message steered after the approval ends the turn.
    finish: async (id: string) => {
      await session.act({ action: "permission", id, option: "accept" });
      const path = `/api/sessions/${session.thread}/agent`;
      const queued = await api<{ message: { id: string } }>(`${path}/messages`, {
        text: "Continue.",
        noteIds: [],
        afterTurn: true,
      });
      expect((await api(`${path}/send-now`, { id: queued.data.message.id })).status).toBe(200);
      return session.until((state) => state.status === "idle");
    },
    change: (value: string) => session.act({ action: "setting", id: "effort", value }),
    reply: (value: unknown) => writeFile(join(home, "codex-effort.json"), JSON.stringify(value)),
    hold: () => writeFile(latch, ""),
    release: () => rm(latch),
  };
}

test("Codex changes only the running turn's effort, across startup and a host reconnect", async () => {
  const { session, send, change, hold, release, log, restart, finish } = await codex();
  await hold();
  const starting = send();
  await session.until((state) => state.status === "working");
  const changing = change("max");
  await release();
  expect((await starting).status).toBe(200);
  expect(effort((await changing).data)).toMatchObject({ value: "max", applies: "live" });
  expect(await log("initialize")).toContainEqual(
    expect.objectContaining({ capabilities: expect.objectContaining({ experimentalApi: true }) }),
  );
  const asked = await session.until((state) => !!state.permission);
  expect(await log("turn/settings/update")).toEqual([
    {
      threadId: session.id,
      turnId: "01a189a8-51d3-7423-871f-562a5bb17616",
      effort: "max",
    },
  ]);
  await restart();
  const resumed = await session.until((state) => !!state.permission);
  expect(effort(resumed)).toMatchObject({ value: "max", applies: "live" });
  expect(resumed.permission).toEqual(asked.permission);
  expect(await log("turn/settings/update")).toHaveLength(1);
  const done = await finish(resumed.permission!.id);
  expect(effort(done).applies).toBeUndefined();
  expect(effort(done).notice).toBeUndefined();
  await send();
  expect((await log("turn/start")).map((params) => params.effort)).toEqual(["high", "max"]);
});

test("A pending Default change survives reconnect, preserving the configured level, label and approval", async () => {
  const { session, send, change, hold, release, log, restart } = await codex();
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  await hold();
  const request = change("default").catch(() => undefined);
  await vi.waitFor(async () => expect(await log("turn/settings/update")).toHaveLength(1));
  expect(effort(await session.state())).toMatchObject({ value: "high" });
  expect((await change("max")).status).toBe(409);
  await restart();
  await request;
  await session.until((state) => !!state.permission);
  await release();
  const resumed = await session.until((state) => effort(state).applies === "live");
  expect(effort(resumed).value).toBe("default");
  expect(resumed.permission).toEqual(permission);
  // The opening configuration is low, though the model's default is medium.
  expect(await log("turn/settings/update")).toEqual([
    { threadId: session.id, turnId: expect.any(String), effort: "low" },
  ]);
});

test("Codex defers unavailable changes, but a real rejection leaves the setting and approval alone", async () => {
  const { session, send, change, reply, log } = await codex();
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  for (const [index, response] of [
    { result: { status: "targetUnavailable" } },
    {
      error: {
        code: -32600,
        message: "turn settings updates require the step_model_switching feature",
      },
    },
    { error: { code: -32601, message: "Method not found" } },
    {
      error: {
        code: -32600,
        message: "Invalid request: unknown variant `turn/settings/update`, expected one of ...",
      },
    },
    {
      error: { code: -32600, message: "turn/settings/update requires experimentalApi capability" },
    },
  ].entries()) {
    await reply(response);
    const value = index % 2 ? "max" : "low";
    const saved = await change(value);
    expect(saved.status).toBe(200);
    expect(effort(saved.data)).toMatchObject({
      value,
      applies: "next",
      notice: expect.any(String),
    });
  }
  for (const response of [
    { result: {} },
    { error: { code: -32600, message: "thread not found" } },
    { error: { code: -32602, message: "This model cannot use max." } },
  ]) {
    await reply(response);
    expect((await change("max")).status).toBe(502);
    expect(effort(await session.state())).toMatchObject({ value: "low", applies: "next" });
  }
  expect((await change("not-offered")).status).toBe(400);
  expect(await log("turn/settings/update")).toHaveLength(8);
  expect((await session.state()).permission).toEqual(permission);
});

test.each([
  { status: "applied", value: "max", wire: "max" },
  { status: "targetUnavailable", value: "default", wire: "low" },
])(
  "A late $status reply reaches the next prompt without marking its turn live",
  async ({ status, value, wire }) => {
    const { session, send, change, hold, release, reply, log } = await codex();
    await send();
    await session.until((state) => !!state.permission);
    await hold();
    await reply({ end: true, result: { status } });
    const changing = change(value);
    await session.until((state) => state.status === "idle");
    const next = send();
    await release();
    expect((await changing).status).toBe(200);
    expect((await next).status).toBe(200);
    expect((await log("turn/start")).map((params) => params.effort)).toEqual(["high", wire]);
    const choice = effort(await session.state());
    expect(choice.value).toBe(value);
    expect(choice.applies).toBeUndefined();
    expect(choice.notice).toBeUndefined();
  },
);

test("An effort for a newly chosen model waits for it, without changing approval or sandbox policy", async () => {
  const { session, send, change, log, finish } = await codex();
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  await session.act({ action: "setting", id: "model", value: "gpt-5.6-terra" });
  const saved = await change("ultra");
  expect(effort(saved.data)).toMatchObject({
    value: "ultra",
    applies: "next",
    notice: expect.stringContaining("model"),
  });
  expect(saved.data.permission).toEqual(permission);
  expect(await log("turn/settings/update")).toEqual([]);
  const done = await finish(permission!.id);
  expect(effort(done).notice).toBeUndefined();
  await send();
  expect((await log("turn/start")).at(-1)).toEqual({
    threadId: session.id,
    input: expect.any(Array),
    model: "gpt-5.6-terra",
    effort: "ultra",
  });
});

test("An idle reset survives the last checkpoint and uses the opening effort on the next prompt", async () => {
  vi.stubEnv("MED_HOLDER_COMPACT_BYTES", "1");
  const { session, send, change, log, finish, restart } = await codex();
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  await finish(permission!.id);
  const saved = await change("default");
  expect(effort(saved.data).applies).toBeUndefined();
  await restart();
  expect(effort(await session.state()).value).toBe("default");
  await send();
  expect((await log("turn/start")).map((params) => params.effort)).toEqual(["high", "low"]);
  expect(await log("turn/settings/update")).toEqual([]);
});

test("Med opts in only for an advertised, unconfigured feature without recording private config", async () => {
  const { log, holders } = await codex();
  const [open] = await log("thread/start");
  expect(open.config).toEqual({ "features.step_model_switching": true });
  expect(await log("config/read")).toEqual([{ cwd: open.cwd, excludeOrigins: true }]);
  const logs = (await readdir(holders)).filter((name) => name.endsWith(".log"));
  expect(logs.length).toBeGreaterThan(0);
  for (const name of logs)
    expect(await readFile(join(holders, name), "utf8")).not.toMatch(
      /config\/read|private-config-marker/,
    );
});

test("An explicit opt-out remains off through reconnect, saving only for the next prompt", async () => {
  const { session, send, change, restart, log, finish } = await codex({ configured: false });
  expect((await log("thread/start"))[0].config).toBeUndefined();
  await send();
  await session.until((state) => !!state.permission);
  await restart();
  const { permission } = await session.until((state) => !!state.permission);
  const saved = await change("max");
  expect(effort(saved.data)).toMatchObject({
    value: "max",
    applies: "next",
    notice: expect.stringContaining("disabled"),
  });
  expect(await log("turn/settings/update")).toEqual([]);
  await finish(permission!.id);
  await send();
  expect((await log("turn/start")).map((params) => params.effort)).toEqual(["high", "max"]);
});

test.each([{ configured: true }, { fail: true }, { silent: true }])(
  "An existing opt-in or failed discovery gets no override %o",
  async (feature) => {
    const { log } = await codex(feature);
    expect((await log("thread/start"))[0].config).toBeUndefined();
  },
);

test("Switching models preserves a live choice, showing a valid fallback for an incompatible model", async () => {
  const { session, send, change, finish, log } = await codex();
  const model = async (value: string) =>
    effort((await session.act({ action: "setting", id: "model", value })).data);
  await model("gpt-5.6-terra");
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  expect(effort((await change("ultra")).data)).toMatchObject({ value: "ultra", applies: "live" });
  expect(await model("gpt-6-luna")).toMatchObject({
    value: "default",
    applies: "next",
    notice: expect.stringContaining("Ultra"),
  });
  expect(await model("gpt-5.6-terra")).toMatchObject({ value: "ultra", applies: "live" });
  await model("gpt-6-luna");
  const done = await finish(permission!.id);
  expect(effort(done).notice).toBeUndefined();
  await send();
  expect((await log("turn/start")).at(-1)).toMatchObject({ model: "gpt-6-luna", effort: "low" });
  expect(await log("turn/settings/update")).toHaveLength(1);
});

test("On resume, Med rechecks the feature and falls back to the advertised default", async () => {
  const { session, restart, send, change, log } = await codex();
  await restart({ reboot: true });
  await send();
  await session.until((state) => !!state.permission);
  expect((await log("thread/resume"))[0].config).toEqual({ "features.step_model_switching": true });
  const saved = await change("default");
  expect(effort(saved.data)).toMatchObject({ value: "default", applies: "live" });
  expect((await log("turn/settings/update"))[0].effort).toBe("medium");
});

test("A compacted Luna checkpoint gives way to Terra and its live Ultra effort on reconnect", async () => {
  vi.stubEnv("MED_HOLDER_COMPACT_BYTES", "1");
  const { session, send, change, restart, finish, log } = await codex({ completeFirst: true });
  await send();
  await session.until((state) => state.status === "idle" && state.turns === 1);
  await session.act({ action: "setting", id: "model", value: "gpt-5.6-terra" });
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  expect(effort((await change("ultra")).data)).toMatchObject({ value: "ultra", applies: "live" });
  await restart();
  const resumed = await session.until((state) => !!state.permission);
  expect(resumed.permission).toEqual(permission);
  expect(resumed.settings.find((setting) => setting.id === "model")?.value).toBe("gpt-5.6-terra");
  expect(effort(resumed)).toMatchObject({ value: "ultra", applies: "live" });
  await finish(permission!.id);
  await send();
  expect((await log("turn/start")).map(({ model, effort }) => [model, effort])).toEqual([
    ["gpt-6-luna", "high"],
    ["gpt-5.6-terra", "high"],
    ["gpt-5.6-terra", "ultra"],
  ]);
  expect(await log("turn/settings/update")).toHaveLength(1);
});

test("Model and read-only selections made during an approval survive restart and the next checkpoint", async () => {
  vi.stubEnv("MED_HOLDER_COMPACT_BYTES", "1");
  const { session, send, restart, finish, log } = await codex({ completeFirst: true });
  await send();
  await session.until((state) => state.status === "idle" && state.turns === 1);
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  await session.act({ action: "setting", id: "model", value: "gpt-5.6-terra" });
  await session.act({ action: "setting", id: "mode", value: "read-only" });
  await restart();
  const resumed = await session.until((state) => !!state.permission);
  expect(resumed.permission).toEqual(permission);
  expect(resumed.settings.map(({ value }) => value)).toEqual([
    "gpt-5.6-terra",
    "high",
    "read-only",
  ]);
  await finish(permission!.id);
  await restart();
  await send();
  expect((await log("turn/start")).at(-1)).toMatchObject({
    model: "gpt-5.6-terra",
    approvalPolicy: "on-request",
    sandboxPolicy: { type: "readOnly" },
  });
  expect(await log("turn/settings/update")).toEqual([]);
});

test.each(["during", "after"])(
  "An older holder restored %s approval cannot silently keep full access after choosing read-only",
  async (when) => {
    vi.stubEnv("MED_HOLDER_COMPACT_BYTES", "1");
    const during = when === "during";
    const { session, send, restart, finish, holders, log } = await codex({ completeFirst: during });
    const mode = (value: string) => session.act({ action: "setting", id: "mode", value });
    if (during) {
      await send();
      await session.until((state) => state.status === "idle" && state.turns === 1);
    }
    await mode("full-access");
    await send();
    const { permission } = await session.until((state) => !!state.permission);
    await mode("read-only");
    if (!during) await finish(permission!.id);
    await restart({
      closed: async () => {
        // Older holders recorded neither pending modes nor opening policy.
        const file = join(
          holders,
          (await readdir(holders)).find((name) => name.endsWith(".log"))!,
        );
        const lines = (await readFile(file, "utf8")).trimEnd().split("\n");
        let found = false;
        const older = lines.map((line) => {
          const entry = parseEntry(line)!;
          if (entry.kind !== "m") return formatEntry(entry);
          const data = JSON.parse(entry.text);
          if (data.mode) return "";
          if (data.checkpoint) {
            found = true;
            delete data.checkpoint.modeChanged;
            delete data.checkpoint.ownPolicy;
          }
          return formatEntry({ ...entry, text: JSON.stringify(data) });
        });
        expect(found).toBe(true);
        await writeFile(file, older.join(""));
      },
    });
    if (during) {
      await session.until((state) => !!state.permission);
      await finish(permission!.id);
    }
    await send();
    expect((await log("turn/start")).slice(-2).map((params) => params.sandboxPolicy?.type)).toEqual(
      ["dangerFullAccess", "readOnly"],
    );
    expect((await mode("default")).status).toBe(409);
    expect((await session.state()).settings.find((setting) => setting.id === "mode")?.value).toBe(
      "read-only",
    );
  },
);

test("A new checkpoint can restore Codex's own policy without changing an outstanding approval", async () => {
  vi.stubEnv("MED_HOLDER_COMPACT_BYTES", "1");
  const { session, send, restart, finish, log } = await codex();
  await session.act({ action: "setting", id: "mode", value: "read-only" });
  await send();
  const { permission } = await session.until((state) => !!state.permission);
  const reset = await session.act({ action: "setting", id: "mode", value: "default" });
  expect(reset.data.permission).toEqual(permission);
  expect(reset.data.settings.find((setting) => setting.id === "mode")).toMatchObject({
    category: "mode",
    name: "Permissions",
    value: "default",
    options: expect.arrayContaining([
      expect.objectContaining({ value: "default", name: "Default permissions" }),
    ]),
  });
  await finish(permission!.id);
  await restart();
  await send();
  expect((await log("turn/start")).at(-1)).toMatchObject({
    approvalPolicy: "untrusted",
    sandboxPolicy: { type: "workspaceWrite", networkAccess: false },
  });
});
