import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { ChangeSet } from "@codemirror/state";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Documents, type Buffer } from "../src/editor/documents";
import { direct, type Writer } from "../src/editor/writer";
import { changeText, newNote, validateEntry } from "../src/vault/records";
import { Vault } from "../src/vault/store";

// One pass crosses every interruption point with every delivery order.
// Set DAMAI_JOURNAL_SEED to replay a case or DAMAI_JOURNAL_CASES to extend
// the sweep. Additional passes vary the edits and the scheduling decisions.
const cuts = ["journal", "writer", "commit", "abort", "ack", "next", "saved"] as const;
const arrivals = ["never", "busy", "offline", "recovering", "after"] as const;
const count = Number(process.env.DAMAI_JOURNAL_CASES ?? cuts.length * arrivals.length);
const start = Number(process.env.DAMAI_JOURNAL_SEED ?? 0);
const runs = process.env.DAMAI_JOURNAL_SEED === undefined ? count : 1;
if (
  !Number.isSafeInteger(start) ||
  start < 0 ||
  start > 0xffffffff ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  runs > 4096
)
  throw Error("Invalid Damai journal seed or case count");

function random(seed: number) {
  // Mix adjacent seeds before sampling the first scheduling decision.
  let state = Math.imul(seed, 0x9e3779b1) >>> 0;
  return (length: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * length);
  };
}

// A reload drops a window's locks even when its application never ran
// cleanup. A second window can observe the journal before that point.
class Locks {
  private held = new Set<string>();
  private waiting = new Map<string, Set<() => void>>();
  async request(
    key: string,
    options: (() => Promise<void>) | { ifAvailable?: boolean; signal?: AbortSignal },
    attempt?: (lock: { name: string } | null) => Promise<void> | void,
  ) {
    if (this.held.has(key)) {
      if (typeof options === "function") throw Error("Two actors claimed the same writer ID");
      if (options.ifAvailable) return attempt!(null);
      const { signal } = options;
      signal?.throwIfAborted();
      const queue = this.waiting.get(key) ?? new Set<() => void>();
      this.waiting.set(key, queue);
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          queue.delete(grant);
          reject(signal?.reason);
        };
        const grant = () => {
          queue.delete(grant);
          signal?.removeEventListener("abort", cancel);
          resolve();
        };
        signal?.addEventListener("abort", cancel, { once: true });
        queue.add(grant);
      });
    } else this.held.add(key);
    try {
      return await (typeof options === "function" ? options() : attempt!({ name: key }));
    } finally {
      this.release(key);
    }
  }
  private release(key: string) {
    const next = this.waiting.get(key)?.values().next().value;
    if (next) next();
    else this.held.delete(key);
  }
  abandon(actor: string) {
    const key = "damai.writer." + actor;
    expect(this.held.has(key)).toBe(true);
    this.release(key);
  }
}

// The oracle uses string splices, independent of CodeMirror change mapping,
// Loro merges and the draft's stored offsets. A separator keeps the two
// writers' regions disjoint, so the answer is independent of peer IDs.
const separator = "\n---\nsea";
const suffix = " / 波🌊";
const chunks = ["A", "🌊", "陸", "\n", "e\u0301", "reef\n", "reef\n", "🐦‍⬛"];
function typeInto(
  buffer: Buffer,
  text: string,
  pick: (n: number) => number,
  log: string[],
  stamp: string,
) {
  function edit(from: number, to: number, insert: string) {
    log.push(JSON.stringify([from, to, insert]));
    const change = ChangeSet.of({ from, to, insert }, buffer.doc.length);
    buffer.edit(undefined, change, change.apply(buffer.doc));
    text = text.slice(0, from) + insert + text.slice(to);
    expect(buffer.doc.toString()).toBe(text);
  }
  const n = pick(5) + 1;
  for (let i = 0; i < n; i++) {
    const units = Array.from(text.slice(0, -separator.length));
    const at = pick(units.length + 1);
    const remove = pick(Math.min(units.length - at, 4) + 1);
    const from = units.slice(0, at).join("").length;
    const to = from + units.slice(at, at + remove).join("").length;
    const insert = remove && pick(3) === 0 ? "" : chunks[pick(chunks.length)];
    edit(from, to, insert);
  }
  // Distinguish successive checkpoints even if the random edits cancel.
  // Repeat the last edit around an undo so a stale save is observable.
  edit(0, 0, stamp);
  edit(0, stamp.length, "");
  edit(0, 0, stamp);
  return text;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

for (let seed = start; seed < start + runs; seed++) {
  const cut = cuts[seed % cuts.length];
  const arrival = arrivals[Math.floor(seed / cuts.length) % arrivals.length];
  it("journal DST seed " + seed + " / " + cut + " / " + arrival, async () => {
    const log: string[] = [];
    const pick = random(seed);
    const locks = new Locks();
    vi.stubGlobal("navigator", { locks });
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("BroadcastChannel", undefined); // deliver refreshes explicitly
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(1_700_000_000_000);
    const key = "journal-dst-" + seed;
    const vaults = new Set<Vault>();
    const errors: unknown[] = [];
    const open = async () => {
      const vault = await Vault.open(key, (error) => errors.push(error));
      vaults.add(vault);
      return vault;
    };
    const session = (vault: Vault, write: Writer = direct) =>
      new Documents(vault, (error) => errors.push(error), write);
    try {
      const vault = await open();
      const note = newNote("shore.md", "reef\nreef\n🏝" + separator, vault.actor, 1);
      await vault.commit([note]);
      const other = await open();
      const peer = await changeText(note, note.text + suffix, other.actor, 2);
      const deliver = async () => {
        log.push("remote");
        await other.commit([peer], { origin: "pull" });
      };
      const interrupted = Error("Simulated process exit");
      const phases = ["writer", "commit", "ack"] as const;
      const last = cut === "writer" ? 0 : cut === "commit" || cut === "abort" ? 1 : 2;
      const typeAt = pick(last + 1);
      const pullAt = pick(last + 1);
      let text = note.text;
      const checkpoint = async (phase: (typeof phases)[number]) => {
        const index = phases.indexOf(phase);
        log.push(phase);
        if (typeAt === index || pick(3) === 0)
          text = typeInto(buffer, text, pick, log, String(index + 1));
        if (arrival === "busy" && pullAt === index) {
          await deliver();
          if (pick(2)) await vault.refresh([note.id]);
        }
        if (cut === phase) throw interrupted;
      };
      let writes = 0;
      const docs = session(vault, async (draft) => {
        if (++writes === 1) await checkpoint("writer");
        else if (cut === "next") throw interrupted;
        return direct(draft);
      });
      await docs.recover();
      const buffer = docs.get(note);
      text = typeInto(buffer, text, pick, log, "0");
      const first = text;
      const commit = vault.commit.bind(vault);
      vi.spyOn(vault, "commit").mockImplementationOnce(async (...args) => {
        await checkpoint("commit");
        if (cut === "abort") {
          // The checkpoint has already requested deletion/rebasing of the
          // journal. Losing the entry write must roll back both operations.
          const put = IDBObjectStore.prototype.put;
          vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
            this: IDBObjectStore,
            value,
            key,
          ) {
            if (this.name === "entries") throw interrupted;
            return put.call(this, value, key);
          });
        }
        const saved = await commit(...args);
        await checkpoint("ack");
        return saved;
      });
      if (cut === "journal") {
        if (arrival === "busy") await deliver();
      } else if (cut === "saved") {
        await docs.flush();
        expect(docs.busy).toBe(false);
      } else {
        await expect(docs.flush()).rejects.toBe(interrupted);
      }
      vi.restoreAllMocks();
      // This read is a barrier for already enqueued IndexedDB writes.
      // A live owner must exclude a second window from replaying them.
      const pending = cut !== "saved";
      const before = cut === "ack" || cut === "next" ? first : pending ? note.text : text;
      const durable = before + (arrival === "busy" ? suffix : "");
      await other.refresh();
      expect(other.entries.get(note.id)?.text).toBe(durable);
      vi.clearAllTimers();
      const opening = session(other);
      expect(await opening.recover()).toBe(0);
      const journals = await other.drafts();
      expect(journals.map((d) => d.text)).toEqual(pending ? [text] : []);
      if (pending && arrival !== "busy") expect(journals[0].base.text).toBe(before);
      const held = cut === "journal" && (arrival === "never" || arrival === "busy");
      if (held) {
        // First launch overlaps a live writer. Its final journal supersedes
        // the one this window saw when it first tried to acquire the lock.
        log.push("late input");
        text = typeInto(buffer, text, pick, log, "4");
        expect((await other.drafts()).map((d) => d.text)).toEqual([text]);
        vi.clearAllTimers();
      } else await opening.close(); // Closing a waiting window cancels its claim.

      // No Documents.close(): that would flush the very state being lost.
      log.push("crash");
      vault.close();
      vaults.delete(vault);
      locks.abandon(vault.actor);
      if (held) {
        // Let the queued grant run. close() joins any recovery it started
        // without asking Documents to rescan the abandoned journal.
        await other.drafts();
        await opening.close();
        expect(await other.drafts()).toEqual([]);
        if (arrival === "never") expect(other.entries.get(note.id)?.text).toBe(text);
      }
      if (arrival === "offline") await deliver();
      const restart = await open();
      const observer = session(other);
      const restored = session(restart, async (draft) => {
        // This window has claimed the abandoned writer. A second attempt
        // during the Loro write must leave its journal untouched.
        expect(await observer.recover()).toBe(0);
        if (arrival === "recovering") await deliver();
        return direct(draft);
      });
      log.push("recover");
      expect(await restored.recover()).toBe(Number(pending && !held));
      if (arrival === "after" || (!pending && arrival === "recovering")) await deliver();
      // A duplicate pull and both recovery attempts must be idempotent.
      if (arrival !== "never") await deliver();
      expect(await observer.recover()).toBe(0);
      expect(await restored.recover()).toBe(0);
      await observer.close();
      await restored.close();
      const final = await open();
      const conflict = pending && ["busy", "offline", "recovering"].includes(arrival);
      const expected = (conflict ? before : text) + (arrival === "never" ? "" : suffix);
      expect((await validateEntry(final.entries.get(note.id))).text).toBe(expected);
      const copies = final.live().filter((e) => e.id !== note.id);
      expect(copies.map((e) => e.text)).toEqual(conflict ? [text] : []);
      if (conflict) expect(copies[0].path).toMatch(/^Recovered\//);
      expect(await final.drafts()).toEqual([]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw Error("DAMAI_JOURNAL_SEED=" + seed + " " + log.join(" "), { cause: error });
    } finally {
      for (const vault of vaults) vault.close();
    }
  });
}
