import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { patchEdits } from "../scripts/patch";
import {
  encodeSelection,
  resolveSelection,
  type Anchors,
  type PresenceSnapshot,
} from "../src/vault/presence";
import { changeText, mergeEntries, newNote, openNote } from "../src/vault/records";
import type { Changes, Entry } from "../src/vault/types";

// The CLI's Problem class shares a file with the Bun-only SQLite store.
vi.mock("bun:sqlite", () => ({ Database: class {} }));

// Give each real Loro document a repeatable peer ID. Initial text uses
// the lower 63 bits, so these edit IDs cannot collide with the origin.
const ids = vi.hoisted(() => ({ peer: 0n }));
vi.mock("loro-crdt/nodejs", async (load) => {
  const { LoroDoc, Cursor } = await load<typeof import("loro-crdt/nodejs")>();
  return {
    Cursor,
    LoroDoc: class extends LoroDoc {
      constructor() {
        super();
        this.setPeerId(++ids.peer);
      }
    },
  };
});

const agent = 1,
  phone = 2,
  laptop = 4;
const followup = phone | 8; // A second edit on the still-disconnected phone.
const joined = agent | laptop;
const origins = { caret: 0, middle: 0, outside: 0, agent, phone, laptop, followup, joined };
type Mark = keyof typeof origins;
type Span = [number, number];

// A seed describes a complete network schedule, independent of earlier runs.
function scenario(seed: number) {
  let state = seed;
  const sample = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const glyphs = ["a", "𠮷", "🐦‍⬛", "e\u0301", "🇸🇬", "\n", "  ", "水", "🦘"];
  const word = () =>
    Array.from({ length: 1 + sample(5) }, () => glyphs[sample(glyphs.length)]).join("");
  const block = word();
  const leading = block.repeat(sample(4));
  const prefix = "⟦" + block + block;
  const middle = block + block + "⟧";
  // No changed glyph occurs in the untouched spans. Include shared high
  // and low surrogate halves, pure insertion/deletion and an exact copy
  // at the end of the match immediately followed by another outside it.
  const variants = [
    ["😃", "🙂", "😀", "🈀"],
    ["λ", "ϕϕϕ", "ΔΔ", "Ω"],
    ["", "🌐", "§", ""],
    ["§", "⌚", "", "🎒"],
    ["‡", "🙃", "µ", "µ"],
    ["‡", "‡", "➀", "➁"],
    ["¶", "🪶", block, ""],
  ];
  const [oldLeft, newLeft, oldRight, newRight] = variants[seed % variants.length];
  const find = prefix + oldLeft + middle + oldRight;
  const replace = prefix + newLeft + middle + newRight;
  const phoneText = "◆" + word(),
    laptopText = "◉" + word(),
    followupText = "▸" + word();
  const reverse = sample(2) === 1;
  // Pick legal interior boundaries, including between combining marks.
  const repeated = Array.from(block + block);
  function split() {
    const offset = 1 + sample(repeated.length - 1);
    return [repeated.slice(0, offset).join(""), repeated.slice(offset).join("")];
  }
  const [prefixStart, prefixEnd] = split();
  const [middleStart, middleEnd] = split();

  // Independent oracle: materialize fragments whose operations have arrived.
  // There is no search, diff, cursor mapping, or merge in this model. Offsets
  // count UTF-16 units, including when identical blocks change their ordinal.
  function model(seen: number) {
    let text = leading + "⟦" + prefixStart;
    function emit(value: string): Span {
      const at = text.length;
      text += value;
      return [at, text.length];
    }
    const caret = emit("");
    const mobile = emit(seen & phone ? phoneText : "");
    emit(prefixEnd);
    const edit = emit(seen & agent ? newLeft : oldLeft);
    const start = text.length;
    emit(middleStart);
    const computer = emit(seen & laptop ? laptopText : "");
    emit(middleEnd + "⟧");
    const range: Span = reverse ? [text.length, start] : [start, text.length];
    emit(seen & agent ? newRight : oldRight);
    const outside = emit(block);
    const extra = emit(seen & 8 ? followupText : "");
    emit(block);
    const spans: Record<Mark, Span> = {
      caret,
      middle: range,
      outside,
      agent: edit,
      phone: mobile,
      laptop: computer,
      followup: extra,
      joined: [edit[0], computer[1]],
    };
    return { text, spans };
  }

  const order = [agent, phone, laptop, followup, joined];
  for (let i = order.length - 1; i > 0; i--) {
    const j = sample(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { model, find, replace, phoneText, laptopText, followupText, order };
}

async function insert(base: Entry, at: number, value: string, actor: string, time: number) {
  const text = base.text.slice(0, at) + value + base.text.slice(at);
  return changeText(base, text, actor, time, [[at, at, at, at + value.length]]);
}

async function simulate(seed: number) {
  ids.peer = (1n << 63n) + (BigInt(seed) << 16n);
  const { model, find, replace, phoneText, laptopText, followupText, order } = scenario(seed);
  const initial = model(0);
  // Exercise both simultaneous first edits and a shared preexisting history.
  const raw = newNote("Tide.md", (seed % 2 ? "!" : "") + initial.text, "origin", 1);
  raw.id = "00000000-0000-4000-8000-" + seed.toString(16).padStart(12, "0");
  const base = seed % 2 ? await changeText(raw, initial.text, "origin", 2, [[0, 1, 0, 0]]) : raw;
  const at = base.text.indexOf(find);
  expect(at).toBeGreaterThanOrEqual(0);
  expect(base.text.indexOf(find, at + 1)).toBe(-1);
  const edits = await patchEdits(at, find, replace, "agent");
  const patched = await changeText(base, base.text.replace(find, replace), "agent", 8, edits);
  const first = await insert(base, initial.spans.phone[0], phoneText, "phone", 7);
  const second = await insert(first, model(phone).spans.followup[0], followupText, "phone", 10);
  const other = await insert(base, initial.spans.laptop[0], laptopText, "laptop", 9);
  const packets: Record<number, Entry> = {
    0: base,
    [agent]: patched,
    [phone]: first,
    [followup]: second,
    [laptop]: other,
    [joined]: await mergeEntries(patched, other),
  };
  const marks = new Map<Mark, Anchors>();
  for (const name of Object.keys(origins) as Mark[]) {
    const source = origins[name];
    const expected = model(source);
    expect(packets[source].text, name).toBe(expected.text);
    marks.set(name, await encodeSelection(packets[source], ...expected.spans[name]));
  }

  // A redirected or unmocked engine would silently randomize peer IDs.
  expect(BigInt(marks.get("agent")!.frontiers[0].peer) >> 16n).toBe((1n << 47n) + BigInt(seed));

  async function check(entry: Entry, seen: number, trace: string) {
    const { text, spans } = model(seen);
    expect(entry.text, trace).toBe(text);
    const note = await openNote(entry);
    try {
      for (const [name, marker] of marks) {
        const where = trace + " · " + name;
        const actual = resolveSelection(note, entry.text, marker);
        const need = origins[name];
        if ((need & seen) !== need) {
          expect(actual, where).toBeUndefined();
          continue;
        }
        const [anchor, head] = spans[name];
        expect(actual, where).toMatchObject({ anchor, head });
        // Resolving a deleted ID can return the right-looking numeric offset.
        // Compare both original IDs to the live characters. A caret and
        // the far edge of a range attach to the preceding code point.
        for (const key of ["anchor", "head"] as const) {
          const offset = key === "anchor" ? anchor : head;
          const after = offset === Math.max(anchor, head);
          const width = after ? Array.from(text.slice(0, offset)).at(-1)!.length : 0;
          const original = note.decodeCursor(marker[key].cursor);
          const live = note.text.getCursor(offset - width)!;
          try {
            expect(live.pos(), where + " " + key).toEqual(original.pos());
          } finally {
            original.free();
            live.free();
          }
        }
      }
    } finally {
      note.close();
    }
  }

  for (const route of [order, order.toReversed()]) {
    let entry = base,
      seen = 0;
    const trace: number[] = [];
    // Duplicate one delivery immediately, then replay older snapshots after
    // convergence. A child and a merged packet can precede their ancestors.
    for (const id of [route[0], ...route, 0, phone, route[0]]) {
      trace.push(id);
      const previous = entry;
      entry = await mergeEntries(entry, structuredClone(packets[id]));
      if ((seen | id) === seen) expect(entry, trace.join("→")).toBe(previous);
      seen |= id;
      await check(entry, seen, trace.join("→"));
    }
  }
}

// DAMAI_AGENT_SEED=N replays one trial. Add DAMAI_AGENT_CASES=128 to widen it.
const first = Number(process.env.DAMAI_AGENT_SEED ?? 7301);
const cases = Number(process.env.DAMAI_AGENT_CASES ?? (process.env.DAMAI_AGENT_SEED ? 1 : 14));
if (first >>> 0 !== first || !Number.isInteger(cases) || cases < 1 || cases > 256)
  throw Error("Use an unsigned 32-bit DAMAI_AGENT_SEED and 1–256 DAMAI_AGENT_CASES.");
for (let i = 0; i < cases; i++) {
  const seed = (first + i) >>> 0;
  it("converges agent patches, offline typing and cursor identities, seed " + seed, () =>
    simulate(seed),
  );
}

// A minimal regression through the production CLI, its private IPC socket,
// SQLite and the real HTTP merge route. No simulated peer IDs in Bun.
it("keeps abc and its cursor when a CLI patch changes both sides of an offline insertion", async () => {
  const cli = fileURLToPath(new URL("../scripts/cli.ts", import.meta.url));
  const home = mkdtempSync(join(tmpdir(), "damai-"));
  const origin = "http://127.0.0.1:5298";
  const token = randomBytes(32).toString("hex");
  const key = join(home, "pair-token");
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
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
  onTestFinished(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    try {
      await done;
    } finally {
      clearTimeout(timer);
    }
  });
  const { url, hub } = await Promise.race([
    once(child.stdout, "data").then(([line]) => JSON.parse(line.toString())),
    once(child, "exit").then(() => {
      throw Error("Synthetic CLI hub exited unexpectedly.");
    }),
  ]);
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync("bun", [cli, ...args, "--home", home], { encoding: "utf8", timeout: 5000 }),
    );
  async function api<T>(route: string, entry?: Entry): Promise<T> {
    const response = await fetch(url + "/api/" + route, {
      headers: {
        Origin: origin,
        Authorization: "Bearer " + token,
        "X-Damai-Hub": hub.id,
        "Content-Type": "application/json",
      },
      method: entry ? "POST" : "GET",
      body: entry ? JSON.stringify({ items: [entry] }) : undefined,
      signal: AbortSignal.timeout(3000),
    });
    expect(response.status).toBe(200);
    return response.json();
  }

  const { id, revision } = run("new", "Tide.md", "--text", "XabcY");
  const base = (await api<Changes>("changes")).items[0];
  const offline = await insert(base, 3, "!", "phone", 3);
  const flags = ["--if-revision", revision, "--port", new URL(url).port];
  const cursor = run("cursor", id, ...flags, "--agent", "Reader", "--anchor", "2");
  const patch = run(
    "patch",
    id,
    ...flags,
    "--agent",
    "Writer",
    "--find",
    "XabcY",
    "--replace",
    "ZabcW",
  );
  expect(patch.presence).toBe("published");
  const { agents } = await api<PresenceSnapshot>("presence");
  expect(agents).toHaveLength(2);
  await api("changes", offline);
  const saved = run("read", id);
  expect(saved.text).toBe("Zab!cW");
  await api("changes", offline);
  expect(run("read", id).revision).toBe(saved.revision);
  const merged = (await api<Changes>("changes")).items[0];
  const writing = await openNote(merged);
  try {
    for (const item of agents) {
      const expected =
        item.session === cursor.session ? { anchor: 2, head: 2 } : { anchor: 0, head: 6 };
      expect(resolveSelection(writing, merged.text, item.selection)).toMatchObject(expected);
    }
  } finally {
    writing.close();
  }
}, 15000);
