import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Documents } from "../src/editor/documents";
import { NativeEdits } from "../src/editor/native-edits";
import { direct } from "../src/editor/writer";
import { changeText, mergeEntries, newNote } from "../src/vault/records";
import { Vault } from "../src/vault/store";

afterEach(() => vi.unstubAllGlobals());

// A second author replaces a line with identical text, or moves it past
// an identical line. A stale phone deletion targets the *original* line.
// Compare the live view mapping against a real disconnected Loro replica.
const arrivals = ["pull", "refresh", "skipped", "composing", "busy"] as const;
const first = Number(process.env.DAMAI_NATIVE_SEED ?? 0);
const cases = Number(process.env.DAMAI_NATIVE_CASES ?? (process.env.DAMAI_NATIVE_SEED ? 1 : 20));
if (first >>> 0 !== first || !Number.isInteger(cases) || cases < 1 || cases > 4096)
  throw Error("Use an unsigned 32-bit DAMAI_NATIVE_SEED and 1–4096 DAMAI_NATIVE_CASES.");
for (let i = 0; i < cases; i++) {
  const seed = (first + i) >>> 0;
  const arrival = arrivals[seed % arrivals.length];
  const initial = Math.floor(seed / arrivals.length) % 2 === 0;
  const move = Math.floor(seed / (2 * arrivals.length)) % 2 === 1;
  it(
    "keeps reinserted characters across a stale phone delete, " + arrival + ", seed " + seed,
    async () => {
      vi.stubGlobal("indexedDB", new IDBFactory());
      vi.stubGlobal("BroadcastChannel", undefined);
      const tokens = ["a", "🌊", "e\u0301", "🧑‍🚀", "岸", "ב", "**x**", "🌴\n🪸"];
      let state = seed;
      function pick() {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return tokens[state >>> 29];
      }
      const prefix = seed === 0 ? "" : pick() + "\n";
      const line = pick() + "\n";
      const tail = pick() + " End.";
      const content = prefix + line + line + tail;
      const start = prefix.length;
      const blank = newNote("Jetty", initial ? content : "", "origin", 1000);
      const base = initial ? blank : await changeText(blank, content, "origin", 1001);
      const one = prefix + line + tail;
      const dropped = await changeText(base, one, "other", 1002, [
        [start, start + line.length, start, start],
      ]);
      const place = move ? start + line.length : start;
      const remote = await changeText(dropped, content, "other", 1003, [
        [place, place, place, place + line.length],
      ]);
      const offline = await changeText(base, one, "phone", 1004, [
        [start, start + line.length, start, start],
      ]);
      const reference = await mergeEntries(remote, offline);
      expect(reference.text).toBe(content);

      const vault = await Vault.open("jetty");
      const other = await Vault.open("jetty");
      const errors: unknown[] = [];
      const docs = new Documents(vault, (e) => errors.push(e), direct);
      try {
        await vault.commit([base]);
        await other.refresh();
        const buffer = docs.get(base);
        let phone = new NativeEdits(buffer.doc);
        const observe = docs.observeChanges((id, changes) => {
          if (id === base.id) phone = phone.receive(changes);
        });
        const dom = new EventTarget();
        const view = { contentDOM: dom, dispatch: () => {} } as unknown as EditorView;
        const { detach } = buffer.attach(view);
        const extra = arrival === "busy" ? "!" : "";
        if (extra) buffer.replace(content + extra);
        if (arrival === "composing") dom.dispatchEvent(new Event("compositionstart"));
        if (arrival === "pull") await vault.commit([remote], { origin: "pull" });
        else {
          if (arrival === "skipped" || arrival === "composing") await other.commit([dropped]);
          if (arrival === "composing") await vault.refresh();
          await other.commit([remote]);
          await vault.refresh();
        }
        if (arrival === "composing") detach();
        await buffer.flush();
        expect(buffer.doc.toString()).toBe(content + extra);
        const result = phone.apply([{ from: start, removed: line, inserted: "" }], one.length);
        observe();
        if (!result.changes.empty)
          buffer.edit(undefined, result.changes, result.changes.apply(buffer.doc));
        await docs.flush();
        if (arrival !== "composing") detach();
        await other.refresh();
        expect(other.entries.get(base.id)?.text).toBe(reference.text + extra);
        expect(buffer.doc.toString()).toBe(reference.text + extra);
        expect(errors).toEqual([]);
      } finally {
        await docs.close();
        vault.close();
        other.close();
      }
    },
  );
}

it.each(["checkpoint", "restart", "independent"])(
  "a native line move survives the same offline deletion after %s",
  async (phase) => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("BroadcastChannel", undefined);
    // Single live writer, no contending locks in either test database.
    vi.stubGlobal("navigator", {
      locks: {
        request: async (_: string, task: unknown, attempt?: (lock: object) => Promise<void>) =>
          typeof task === "function" ? task() : attempt?.({}),
      },
    });
    const vault = await Vault.open("moving"),
      copy = await Vault.open("restart");
    const errors: unknown[] = [];
    const docs = new Documents(vault, (e) => errors.push(e), direct);
    const restored = new Documents(copy, (e) => errors.push(e), direct);
    try {
      const line = "海🌊\n",
        suffix = "b\nb\n",
        content = line.repeat(2) + suffix;
      const base = newNote("Jetty", content, "origin", 1000);
      await vault.commit([base]);
      const remote = await changeText(base, line + suffix, "other", 1001, [[0, line.length, 0, 0]]);
      const buffer = docs.get(base);
      const { changes } = new NativeEdits(buffer.doc).apply(
        [
          { from: 0, removed: line, inserted: "" },
          { from: line.length, removed: "", inserted: line },
        ],
        content.length,
      );
      buffer.edit(undefined, changes, changes.apply(buffer.doc));
      await buffer.journaled();
      const [draft] = await vault.drafts();
      expect(draft.edits).toEqual([
        [0, line.length, 0, 0],
        [line.length * 2, line.length * 2, line.length, line.length * 2],
      ]);
      if (phase !== "checkpoint") {
        // Recreate exactly the durable state at the journal boundary.
        await copy.commit([base]);
        await copy.saveDraft(draft);
        if (phase === "independent") {
          // A second move, entirely outside the phone's edits, changes
          // the snapshot while leaving the visible journal text intact.
          const from = line.length * 2;
          const removed = await changeText(base, line.repeat(2) + "b\n", "peer", 1010, [
            [from, from + 2, from, from],
          ]);
          const moved = await changeText(removed, content, "peer", 1011, [
            [from + 2, from + 2, from + 2, from + 4],
          ]);
          await copy.commit([moved], { origin: "pull" });
        }
        expect(await restored.recover()).toBe(1);
        expect(await restored.recover()).toBe(0);
      } else await docs.flush();
      const db = phase !== "checkpoint" ? copy : vault;
      await db.commit([remote], { origin: "pull" });
      expect(db.entries.get(base.id)?.text).toBe(content);
      expect(await db.drafts()).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await docs.close();
      await restored.close();
      vault.close();
      copy.close();
    }
  },
);

it("an empty patch never allocates new Loro IDs or advances the edit clock", async () => {
  const note = newNote("Jetty", "Tide", "origin", 1000);
  expect(await changeText(note, note.text, "agent", 1010, [[4, 4, 4, 4]])).toBe(note);
});
