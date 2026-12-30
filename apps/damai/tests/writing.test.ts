import "fake-indexeddb/auto";
import { defaults, restoreSettings } from "../src/vault/settings";
import {
  ChangeSet,
  EditorState,
  Text,
  Transaction,
  type ChangeSpec,
  type TransactionSpec,
} from "@codemirror/state";
import { history, undo, redo, undoDepth } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Documents, mirrored, textChange, type Buffer } from "../src/editor/documents";
import { UndoMemory } from "../src/editor/undo";
import { direct, WriterClient, type Writer } from "../src/editor/writer";
import {
  changeText,
  mergeEntries,
  newNote,
  renameEntry,
  validateEntry,
} from "../src/vault/records";
import { Vault, type Draft } from "../src/vault/store";
import type { Entry } from "../src/vault/types";

const vaults = new Set<Vault>();
const sessions = new Set<Documents>();
afterEach(async () => {
  for (const docs of sessions) await docs.close();
  sessions.clear();
  for (const vault of vaults) vault.close();
  vaults.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function open(key: string = crypto.randomUUID()) {
  const vault = await Vault.open(key);
  vaults.add(vault);
  return vault;
}

function session(vault: Vault, writer: Writer = direct) {
  const docs = new Documents(
    vault,
    (error) => {
      throw error;
    },
    writer,
  );
  sessions.add(docs);
  return docs;
}

function journal(base: Entry, text: string): Draft {
  return { id: base.id, actor: "closed", at: 1, token: crypto.randomUUID(), base, text };
}

// Only the DOM composition events and dispatch boundary are simulated.
// A real CodeMirror state checks every edit and reflected UTF-16 offset.
function pane(buffer: Buffer) {
  const dom = new EventTarget() as EventTarget & { editContext?: EventTarget };
  let state = EditorState.create({ doc: buffer.doc, extensions: [history()] });
  const view = {
    contentDOM: dom,
    get state() {
      return state;
    },
    dispatch(input: Transaction | TransactionSpec) {
      const tr = input instanceof Transaction ? input : state.update(input);
      state = tr.state;
      if (tr.docChanged && !tr.annotation(mirrored)) buffer.edit(view, tr.changes, state.doc);
    },
  } as unknown as EditorView;
  return {
    dom,
    view,
    ...buffer.attach(view),
    get text() {
      return state.doc.toString();
    },
    prepend(text: string) {
      view.dispatch({ changes: { from: 0, insert: text } });
    },
  };
}

function input(buffer: Buffer, spec: ChangeSpec) {
  const changes = ChangeSet.of(spec, buffer.doc.length);
  buffer.edit(undefined, changes, changes.apply(buffer.doc));
}

it("retains the identity of repeated lines across independent edits and deletes", async () => {
  const note = newNote("duplicate.md", "abc\nabc\n", "start", 1);
  async function save(spec: ChangeSpec) {
    const vault = await open();
    await vault.commit([note]);
    const docs = session(vault);
    input(docs.get(note), spec);
    await docs.flush();
    return vault.entries.get(note.id)!;
  }
  const removeFirst = await save({ from: 0, to: 4 });
  const punctuateLast = await save({ from: 7, insert: "!" });
  const removeLast = await save({ from: 4, to: 8 });
  for (const [edit, text] of [
    [punctuateLast, "abc!\n"],
    [removeLast, ""],
  ] as const) {
    const forward = await mergeEntries(removeFirst, edit);
    const reverse = await mergeEntries(edit, removeFirst);
    expect((await validateEntry(forward)).text).toBe(text);
    expect((await validateEntry(reverse)).text).toBe(text);
    expect((await mergeEntries(forward, reverse)).text).toBe(text);
  }
});

for (const succeeds of [false, true]) {
  it(
    "retains exact offsets in a live and recovered draft when a prior checkpoint " +
      (succeeds ? "succeeds" : "fails"),
    async () => {
      const vault = await open();
      const note = newNote("lines.md", "abc\nabc\n", "start", 1);
      await vault.commit([note]);
      const gate = Promise.withResolvers<void>();
      let started = false;
      const docs = session(vault, async (draft) => {
        if (!started) {
          started = true;
          await gate.promise;
          if (!succeeds) throw Error("Interrupted checkpoint");
        }
        // Simulate losing this window just before the second checkpoint.
        else if (draft.text.endsWith("!")) throw Error("Stopped");
        return direct(draft);
      });
      const buffer = docs.get(note);
      input(buffer, { from: 0, insert: "🐟\n" });
      const saving = docs.flush();
      input(buffer, { from: 3, to: 7 });
      input(buffer, { from: buffer.doc.length, insert: "!" });
      gate.resolve();
      await expect(saving).rejects.toThrow(succeeds ? "Stopped" : "Interrupted checkpoint");
      const [draft] = await vault.drafts();
      const current = vault.entries.get(note.id)!;
      expect(draft.base.text).toBe(succeeds ? "🐟\nabc\nabc\n" : note.text);

      const recovered = await open();
      await recovered.commit([current]);
      await recovered.saveDraft({ ...draft, at: 1 });
      expect(await session(recovered).recover()).toBe(1);
      expect(await recovered.drafts()).toEqual([]);
      const other = await changeText(note, "abc\nabc?\n", "remote");
      await recovered.commit([other], { origin: "pull" });
      expect(recovered.live().map((n) => n.text)).toEqual(["🐟\nabc?\n!"]);

      input(buffer, { from: buffer.doc.length, insert: "…" });
      await vault.commit([other], { origin: "pull" });
      await docs.flush();
      expect(buffer.doc.toString()).toBe("🐟\nabc?\n!…");
      expect(await vault.drafts()).toEqual([]);
    },
  );
}

it("rejoins surrogate pairs that a DOM diff split when applying multiple replacements", async () => {
  const vault = await open();
  const note = newNote("emoji.md", "🐟 and 𐀀", "start", 1);
  await vault.commit([note]);
  const docs = session(vault);
  input(docs.get(note), [
    { from: 1, to: 2, insert: "🐠"[1] },
    { from: 7, to: 8, insert: "𐐀"[0] },
  ]);
  await docs.flush();
  expect((await validateEntry(vault.entries.get(note.id))).text).toBe("🐠 and 𐐀");
});

for (const source of ["hub", "tab", "suspended tab", "racing save"]) {
  it("maps the caret and undo between disjoint edits from a " + source, async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const vault = await open();
    const note = newNote("water.md", "abc🌊def", "start");
    await vault.commit([note]);
    const docs = session(vault);
    const buffer = docs.get(note);
    const { view, detach } = pane(buffer);
    try {
      view.dispatch({ changes: { from: 3, insert: "L" }, selection: { anchor: 4 } });
      if (source !== "racing save") await docs.flush();
      const current = vault.entries.get(note.id)!;
      if (source.endsWith("tab")) {
        const other = session(await open(vault.key));
        const second = other.get(current);
        input(second, { from: 0, insert: "🌙 " });
        if (source === "suspended tab") await other.flush();
        input(second, { from: second.doc.length, insert: " 猫" });
        await other.flush();
        await vault.refresh([note.id]);
      } else {
        const edit = await changeText(current, "🌙 " + current.text + " 猫", "elsewhere");
        await vault.commit([edit], { origin: "pull" });
        await docs.flush();
      }
      expect(view.state.doc.toString()).toBe("🌙 abcL🌊def 猫");
      expect(view.state.selection.main.head).toBe(7);
      expect(undoDepth(view.state)).toBe(1);
      expect(undo(view)).toBe(true);
      expect(buffer.doc.toString()).toBe("🌙 abc🌊def 猫");
      await docs.flush();
      expect(vault.entries.get(note.id)?.text).toBe("🌙 abc🌊def 猫");
      expect(redo(view)).toBe(true);
      expect(buffer.doc.toString()).toBe("🌙 abcL🌊def 猫");
    } finally {
      detach();
    }
  });
}

it("maps a parked undo through a pull arriving before the last pane's checkpoint", async () => {
  const vault = await open();
  const note = newNote("water.md", "abc🌊def", "start");
  await vault.commit([note]);
  const remote = await changeText(note, "🌙 abc🌊def 猫", "remote");
  const docs = session(vault);
  const buffer = docs.get(note);
  const { view, detach } = pane(buffer);
  const memory = new UndoMemory();
  const stop = docs.observeChanges((id, changes) => memory.map(id, changes));
  view.dispatch({ changes: { from: 3, insert: "L" }, selection: { anchor: 4 } });
  await vault.commit([remote], { origin: "pull" });
  memory.remember("left", "tab", view.state, note.id);
  detach();
  await docs.flush();
  stop();
  expect(buffer.doc.toString()).toBe("🌙 abcL🌊def 猫");
  let state = EditorState.create({
    doc: buffer.doc,
    extensions: [history(), memory.resume("left", "tab", buffer.doc)],
  });
  expect(
    undo({
      state,
      dispatch: (tr) => {
        state = tr.state;
      },
    }),
  ).toBe(true);
  expect(state.doc.toString()).toBe("🌙 abc🌊def 猫");
  expect(
    redo({
      state,
      dispatch: (tr) => {
        state = tr.state;
      },
    }),
  ).toBe(true);
  expect(state.doc.toString()).toBe("🌙 abcL🌊def 猫");
});

it("maps the caret across a first hub snapshot on a previously unedited note", async () => {
  const vault = await open();
  const note = newNote("water.md", "abc🌊def", "start");
  await vault.commit([note]);
  const { view, detach } = pane(session(vault).get(note));
  try {
    view.dispatch({ selection: { anchor: 3 } });
    const edit = await changeText(note, "🌙 abc🌊def 猫", "elsewhere");
    await vault.commit([edit], { origin: "pull" });
    expect(view.state.selection.main.head).toBe(6);
  } finally {
    detach();
  }
});

for (const source of ["deferred pulls", "checkpoint acknowledgement"]) {
  it("keeps a local deletion anchored between edits during " + source, async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const vault = await open();
    const note = newNote("water.md", "abc🌊def", "start");
    await vault.commit([note]);
    const docs = session(vault);
    const { view, dom, detach } = pane(docs.get(note));
    const pull = async (text: string) => {
      const edit = await changeText(vault.entries.get(note.id)!, text, "elsewhere");
      await vault.commit([edit], { origin: "pull" });
    };
    try {
      view.dispatch({ changes: { from: 2, to: 3 }, selection: { anchor: 2 } });
      if (source === "deferred pulls") {
        await docs.flush();
        dom.dispatchEvent(new Event("compositionstart"));
        await pull("🌙 ab🌊def");
        await pull("🌙 ab🌊def 猫");
        expect(view.state.doc.toString()).toBe("ab🌊def");
        dom.dispatchEvent(new Event("compositionend"));
        await vi.advanceTimersByTimeAsync(21);
      } else {
        // Two pulls finish after the durable checkpoint but before the
        // waiting editor resumes. The returned row is no longer current.
        const commit = vault.commit.bind(vault);
        vi.spyOn(vault, "commit").mockImplementationOnce(async (...args) => {
          const saved = await commit(...args);
          await pull("🌙 ab🌊def");
          await pull("🌙 ab🌊def 猫");
          return saved;
        });
        await docs.flush();
      }
      expect(view.state.doc.toString()).toBe("🌙 ab🌊def 猫");
      expect(view.state.selection.main.head).toBe(5);
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe("🌙 abc🌊def 猫");
      await docs.flush();
      expect(vault.entries.get(note.id)?.text).toBe("🌙 abc🌊def 猫");
      expect(redo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe("🌙 ab🌊def 猫");
    } finally {
      detach();
    }
  });
}

it("rejects inconsistent local mapping hints before applying a remote change", async () => {
  const vault = await open();
  const note = newNote("water.md", "sea", "start");
  await vault.commit([note]);
  const docs = session(vault);
  const active = pane(docs.get(note));
  const hint = vi.spyOn(vault, "editsFrom");
  hint.mockReturnValueOnce([[0, 2, 0, 1]]).mockReturnValueOnce([[500, 500, 0, 1]]);
  for (const text of ["ocean", "ocean!"]) {
    const next = await changeText(vault.entries.get(note.id)!, text, "remote");
    await vault.commit([next], { origin: "pull" });
    expect(active.text).toBe(text);
  }
  active.prepend("Blue ");
  await docs.flush();
  expect(vault.entries.get(note.id)?.text).toBe("Blue ocean!");
  active.detach();
});

for (const seed of [13, 7709]) {
  it(
    "saves typing that races a checkpoint and an independent remote edit, seed " + seed,
    async () => {
      const vault = await open();
      const note = newNote("field.md", "🐟\n海", "start", 1);
      await vault.commit([note]);
      let gate: Promise<void> | undefined;
      const docs = session(vault, async (draft) => {
        const blocked = gate;
        gate = undefined;
        await blocked;
        return direct(draft);
      });
      const buffer = docs.get(note),
        left = pane(buffer),
        right = pane(buffer);
      let state = seed;
      const sample = (n: number) =>
        Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
      for (let i = 0; i < 12; i++) {
        const base = vault.entries.get(note.id)!;
        const input = sample(2) ? left : right;
        const marker = String.fromCodePoint(0x4e00 + i);
        input.prepend(marker);
        const blocked = Promise.withResolvers<void>();
        gate = blocked.promise;
        const flushing = docs.flush();
        const remote = await changeText(
          base,
          base.text + String.fromCodePoint(0x5000 + i),
          "remote",
          i + 2,
        );
        const extra = sample(4) + 1;
        const position = sample(extra + 1);
        let expected = marker + base.text;
        for (let j = 0; j <= extra; j++) {
          if (j === position) await vault.commit([remote], { origin: "pull" });
          if (j === extra) break;
          const token = String.fromCodePoint(0x1f600 + i * 4 + j);
          (sample(2) ? left : right).prepend(token);
          expected = token + expected;
        }
        expect(buffer.doc.toString()).toBe(expected);
        blocked.resolve();
        await flushing;
        expected += remote.text.slice(base.text.length);
        const persisted = await validateEntry(vault.entries.get(note.id));
        expect(persisted.text, "round " + i).toBe(expected);
        expect([left.text, right.text, buffer.doc.toString()]).toEqual([
          expected,
          expected,
          expected,
        ]);
        expect(await vault.drafts()).toEqual([]);
        expect(docs.busy).toBe(false);
      }
      left.detach();
      right.detach();
    },
  );
}

it("defers a remote render through the final IME input and accepts it when a composing pane detaches", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const vault = await open(),
    base = newNote("test.md", "base", "start", 1);
  await vault.commit([base]);
  const docs = session(vault),
    buffer = docs.get(base),
    a = pane(buffer),
    b = pane(buffer);
  a.dom.dispatchEvent(new Event("compositionstart"));
  await vault.commit([await changeText(base, "base!", "remote")], { origin: "pull" });
  expect(a.text).toBe("base");
  a.dom.dispatchEvent(new Event("compositionend"));
  buffer.accept();
  expect(a.text).toBe("base");
  a.prepend("雨");
  await docs.flush();
  await vi.advanceTimersByTimeAsync(21);
  expect([a.text, b.text]).toEqual(["雨base!", "雨base!"]);
  a.dom.dispatchEvent(new Event("compositionstart"));
  await vault.commit([await changeText(vault.entries.get(base.id)!, "雨base!!", "remote")], {
    origin: "pull",
  });
  a.detach();
  expect(b.text).toBe("雨base!!");
  b.detach();
});

it("tracks the active EditContext across reading mode, repeated compositions and detach", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const vault = await open();
  let note = newNote("ime.md", "base", "start");
  await vault.commit([note]);
  const docs = session(vault);
  const buffer = docs.get(note);
  const a = pane(buffer),
    b = pane(buffer);
  const remote = async () => {
    note = await changeText(note, note.text + "!", "remote");
    await vault.commit([note], { origin: "pull" });
  };
  const context = (a.dom.editContext = new EventTarget());
  a.rebind();
  context.dispatchEvent(new Event("compositionstart"));
  await remote();
  expect(a.text).toBe("base");
  expect(buffer.matches(note)).toBe(false);
  context.dispatchEvent(new Event("compositionend"));
  context.dispatchEvent(new Event("compositionstart"));
  await vi.advanceTimersByTimeAsync(25);
  expect(a.text).toBe("base");
  a.dom.editContext = undefined;
  a.rebind();
  await vi.advanceTimersByTimeAsync(25);
  expect(a.text).toBe("base!");
  context.dispatchEvent(new Event("compositionstart"));
  await remote();
  expect(a.text).toBe("base!!");
  a.dom.editContext = context;
  a.rebind();
  context.dispatchEvent(new Event("compositionstart"));
  await remote();
  expect(b.text).toBe("base!!");
  a.detach();
  context.dispatchEvent(new Event("compositionstart"));
  await remote();
  expect(b.text).toBe("base!!!!");
  b.detach();
});

it("replays the latest journal on its preceding checkpoint after a crash, without duplicating text", async () => {
  const vault = await open(),
    base = newNote("field.md", "base", "a", 1);
  await vault.commit([base]);
  const first = journal(base, "base1"),
    second = journal(base, "base12");
  second.after = { token: first.token, edits: [[5, 5, 5, 6]] };
  await vault.saveDraft(first);
  await vault.saveDraft(second);
  await vault.commit([await direct(first)], { draft: first, derivedFrom: base });
  expect((await vault.drafts())[0].token).toBe(second.token);
  vault.close();
  vaults.delete(vault);
  const reopened = await open(vault.key),
    docs = session(reopened);
  expect(await docs.recover()).toBe(1);
  expect(reopened.live()).toHaveLength(1);
  expect(reopened.entries.get(base.id)?.text).toBe("base12");
  expect(await reopened.drafts()).toEqual([]);
  expect(await docs.recover()).toBe(0);
});

it("rebases a late journal written behind the checkpoint lock only for its own token", async () => {
  const vault = await open();
  const note = newNote("lines.md", "abc\nabc\n", "start", 1);
  await vault.commit([note]);
  const first = journal(note, "x\n" + note.text);
  const late: Draft = {
    ...journal(note, "x\nabc\n"),
    edits: [[0, 4, 0, 2]],
    after: { token: first.token, edits: [[2, 6, 2, 2]] },
  };
  await vault.saveDraft(first);
  await vault.commit([await direct(first)], { derivedFrom: note, draft: first });
  await vault.saveDraft({ ...late, after: { token: "different", edits: [] } });
  expect((await vault.drafts())[0].base.text).toBe(note.text);
  await vault.saveDraft(late);
  const reopened = await open(vault.key);
  expect(await session(reopened).recover()).toBe(1);
  await reopened.commit([await changeText(note, "abc\nabc!\n", "remote")], { origin: "pull" });
  expect(reopened.live().map((item) => item.text)).toEqual(["x\nabc!\n"]);
  expect(await reopened.drafts()).toEqual([]);
});

it("does not consume a journal superseded while recovery computes its Loro edit", async () => {
  const vault = await open(),
    base = newNote("field.md", "base", "a", 1);
  await vault.commit([base]);
  await vault.saveDraft(journal(base, "old"));
  const replacement = journal(base, "new");
  const docs = session(vault, async (draft) => {
    await vault.saveDraft(replacement);
    return direct(draft);
  });
  expect(await docs.recover()).toBe(0);
  expect(vault.entries.get(base.id)?.text).toBe("base");
  expect(await vault.drafts()).toEqual([replacement]);
});

it("preserves an intervening edit and a separate recovery copy when the base changes during recovery", async () => {
  const vault = await open(),
    base = newNote("field.md", "base", "a", 1);
  await vault.commit([base]);
  const draft = journal(base, "base12");
  await vault.saveDraft(draft);
  const docs = session(vault, async (d) => {
    await vault.commit([await changeText(base, "base1", "earlier")]);
    return direct(d);
  });
  expect(await docs.recover()).toBe(1);
  expect(vault.entries.get(base.id)?.text).toBe("base1");
  expect(vault.live().find((e) => e.path.startsWith("Recovered/"))?.text).toBe("base12");
  expect(await vault.drafts()).toEqual([]);
});

it("recovers exactly once when two tabs race for the same abandoned journal", async () => {
  const a = await open(),
    base = newNote("field.md", "base", "a", 1);
  await a.commit([base]);
  const b = await open(a.key);
  await a.saveDraft(journal(base, "base🕊"));
  const results = await Promise.all([session(a).recover(), session(b).recover()]);
  expect(results.sort((x, y) => x - y)).toEqual([0, 1]);
  const reopened = await open(a.key);
  expect(reopened.entries.get(base.id)?.text).toBe("base🕊");
  expect(await reopened.drafts()).toEqual([]);
  expect(reopened.live()).toHaveLength(1);
});

it("keeps 30 spaced pre-edit versions, skipping renames and duplicate text", async () => {
  let now = 1;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const vault = await open();
  let e = newNote("field.md", "0", "a");
  await vault.commit([e]);
  await vault.commit([e]);
  e = renameEntry(e, "other.md", "a");
  await vault.commit([e]);
  expect(await vault.history(e.id)).toEqual([]);
  for (let i = 1; i <= 33; i++) {
    e = await changeText(e, String(i), "a");
    await vault.commit([e]);
    if (i !== 1) now += 300_000;
  }
  const history = await vault.history(e.id);
  expect(history.map((row) => row.text)).toEqual(
    Array.from({ length: 30 }, (_, i) => String(i + 3)),
  );
});

it("waits for a second note dirtied during another note's slow save", async () => {
  const vault = await open(),
    a = newNote("a.md", "a", "a"),
    b = newNote("b.md", "b", "b");
  await vault.commit([a, b]);
  const gate = Promise.withResolvers<void>();
  const docs = session(vault, async (draft) => {
    if (draft.id === a.id) await gate.promise;
    return direct(draft);
  });
  docs.get(a).replace("A");
  const saving = docs.flush();
  docs.get(b).replace("B");
  gate.resolve();
  await saving;
  expect(docs.busy).toBe(false);
  expect(vault.entries.get(b.id)?.text).toBe("B");
  expect(await vault.drafts()).toEqual([]);
});

it("retains an incomplete Unicode draft without blocking recovery of other notes", async () => {
  const vault = await open(),
    a = newNote("a.md", "a", "a"),
    b = newNote("b.md", "b", "b");
  await vault.commit([a, b]);
  const partial = journal(a, "a\ud83d");
  await vault.saveDraft(partial);
  await vault.saveDraft(journal(b, "b🖋"));
  const report = vi.fn();
  const docs = new Documents(vault, report, direct);
  sessions.add(docs);
  expect(await docs.recover()).toBe(1);
  expect(report).toHaveBeenCalledTimes(1);
  expect(await vault.drafts()).toEqual([partial]);
  expect(vault.entries.get(a.id)?.text).toBe("a");
  expect(vault.entries.get(b.id)?.text).toBe("b🖋");
});

it("warms one writer at first input and defers processing until the checkpoint", async () => {
  const opened = vi.fn(),
    sent = vi.fn();
  class UnavailableWorker {
    onerror?: () => void;
    constructor() {
      opened();
    }
    postMessage() {
      sent();
      queueMicrotask(() => this.onerror?.());
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", UnavailableWorker);
  const vault = await open();
  const entry = newNote("new.md", "", "author", 1);
  const second = newNote("other.md", "", "author", 2);
  await vault.commit([entry, second]);
  const docs = new Documents(vault, (error) => {
    throw error;
  });
  sessions.add(docs);
  const first = docs.get(entry);
  expect(opened).not.toHaveBeenCalled();
  first.replace("First");
  expect(opened).toHaveBeenCalledTimes(1);
  first.replace("Draft");
  docs.get(second).replace("Second");
  expect(opened).toHaveBeenCalledTimes(1);
  expect(sent).not.toHaveBeenCalled();
  await docs.flush();
  expect(sent).toHaveBeenCalled();
  expect(vault.entries.get(entry.id)?.text).toBe("Draft");
  expect(vault.entries.get(second.id)?.text).toBe("Second");
  expect(await vault.drafts()).toEqual([]);
});

it("continues saving locally if the worker fails to load", async () => {
  class BrokenWorker {
    onerror?: () => void;
    postMessage() {
      queueMicrotask(() => this.onerror?.());
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", BrokenWorker);
  const writer = new WriterClient();
  try {
    const base = newNote("test.md", "base", "a", 1);
    const result = await writer.write(journal(base, "base!"));
    expect((await validateEntry(result)).text).toBe("base!");
    expect((await writer.write(journal(result, "base!!"))).text).toBe("base!!");
  } finally {
    writer.close();
  }
});

it("maps randomized Unicode changes without splitting surrogate pairs", () => {
  const alphabet = ["💬", "🐾", "𐀀", "𐐀", "字", "a", "\n", "ü", "\u0301"];
  let state = 773;
  const sample = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const string = () =>
    Array.from({ length: sample(8) }, () => alphabet[sample(alphabet.length)]).join("");
  for (let i = 0; i < 300; i++) {
    const prefix = string(),
      suffix = string();
    const before = prefix + string() + suffix,
      after = prefix + string() + suffix;
    const changes = textChange(before, after);
    expect(changes.apply(Text.of(before.split("\n"))).toString()).toBe(after);
    changes.iterChanges((from, to, _a, _b, inserted) => {
      expect(before.slice(from, to).isWellFormed()).toBe(true);
      expect(inserted.toString().isWellFormed()).toBe(true);
    });
  }
});

it("changes only the original default type settings when opening an early workspace", () => {
  const prior = {
    ...defaults,
    theme: "dark",
    vim: true,
    font: "serif",
    fontSize: 18,
    measure: 75,
    lineHeight: 1.54,
  };
  expect(restoreSettings(prior, true)).toEqual({ ...defaults, theme: "dark", vim: true });
  expect(restoreSettings(prior, false)).toEqual(prior);
  expect(restoreSettings({ ...prior, measure: 80 }, true)).toEqual({ ...prior, measure: 80 });
  expect(restoreSettings({ font: "serif" }, true)).toEqual({ ...defaults, font: "serif" });
  expect(prior.font).toBe("serif");
});
