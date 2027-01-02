import type { NotesBackend } from "../vault/backend";
import { Annotation, type ChangeDesc, ChangeSet, Text, Transaction } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import {
  displayName,
  type Edit,
  EngineUnavailable,
  incomingEdits,
  newNote,
  renameEntry,
} from "../vault/records";
import { PathConflict } from "../vault/paths";
import { advanceDraft, StaleFile, type Draft } from "../vault/write-state";
import type { Entry } from "../vault/types";
import { WriterClient, type Writer } from "./writer";

export const mirrored = Annotation.define<boolean>();
type Problems = (e: unknown) => void;

export function textChange(before: string, after: string) {
  let from = 0,
    a = before.length,
    b = after.length;
  while (from < a && from < b && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  if (from > 0 && /[\ud800-\udbff]/.test(before[from - 1])) from--;
  while (a > from && b > from && before.charCodeAt(a - 1) === after.charCodeAt(b - 1)) {
    a--;
    b--;
  }
  if (a < before.length && /[\udc00-\udfff]/.test(before[a])) {
    a++;
    b++;
  }
  return ChangeSet.of({ from, to: a, insert: after.slice(from, b) }, before.length);
}
function ranges(changes: ChangeDesc) {
  const result: Edit[] = [];
  changes.iterChangedRanges((from, to, start, end) => result.push([from, to, start, end]));
  return result;
}

// Mapping a single replacement through CodeMirror's history can discard
// a local undo between two unrelated remote changes. Use precise ranges
// only if they reproduce the authoritative text from this exact editor.
function project(before: Text, after: string, edits?: Edit[]) {
  if (edits?.length) {
    try {
      const changes = ChangeSet.of(
        edits.map(([from, to, start, end]) => ({ from, to, insert: after.slice(start, end) })),
        before.length,
      );
      const doc = changes.apply(before);
      if (doc.toString() === after) return { changes, doc };
    } catch {
      // An invalid local hint must not prevent a committed note from opening.
    }
  }
  const changes = textChange(before.toString(), after);
  return { changes, doc: changes.apply(before) };
}

type Observer = (file: string, changes: ChangeSet) => void;
export class Buffer {
  private views = new Set<EditorView>();
  private unobserve?: () => void;
  private base: Entry;
  private observers = new Set<() => void>();
  private content: Text;
  private draft?: Draft;
  private edits?: ChangeDesc;
  private merged?: { latest: Entry; edits: Edit[] };
  private following?: { token: string; edits: ChangeDesc };
  private checkpoint?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private composing = new Set<EditorView>();
  private pendingIO?: Promise<unknown>;
  private journalError?: unknown;
  constructor(
    private vault: NotesBackend,
    entry: Entry,
    private write: Writer,
    private problem: Problems,
    private retry: () => void,
    private prepare?: () => void,
    private changed?: Observer,
  ) {
    this.base = entry;
    this.content = Text.of(entry.text.split("\n"));
  }
  // Render-only consumers resolve against this exact immutable base.
  // Pending offsets are projected on receipt, never by comparing plaintext.
  get basis() {
    return this.base;
  }
  get pending() {
    return this.edits;
  }
  observeBase(fn: () => void) {
    this.observers.add(fn);
    return () => {
      this.observers.delete(fn);
    };
  }
  private changedBase() {
    for (const fn of this.observers) fn();
  }
  get doc() {
    return this.content;
  }
  get busy() {
    return !!this.checkpoint || !!this.draft;
  }
  matches(entry: Entry) {
    return !this.busy && !this.composing.size && this.base === entry;
  }
  get open() {
    return this.views.size > 0;
  }
  attach(view: EditorView) {
    this.views.add(view);
    this.unobserve ??= this.vault.observeText?.(this.base.id, () =>
      this.busy ? undefined : this.base,
    );
    let settling: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(settling);
      this.composing.add(view);
    };
    const end = () => {
      // CodeMirror delivers the final DOM change after compositionend.
      // Keep deferring remote updates during that gap and any new composition.
      clearTimeout(settling);
      settling = setTimeout(() => {
        this.composing.delete(view);
        this.accept();
      }, 20);
    };
    // Android Chrome routes IME events through EditContext. CodeMirror
    // attaches it to the content element only while the pane is editable.
    const content = view.contentDOM as HTMLElement & { editContext?: EventTarget };
    let input: EventTarget | undefined;
    const unbind = () => {
      input?.removeEventListener("compositionstart", start);
      input?.removeEventListener("compositionend", end);
    };
    const rebind = () => {
      const next = content.editContext ?? content;
      if (input === next) return;
      unbind();
      if (this.composing.has(view)) end();
      input = next;
      input.addEventListener("compositionstart", start);
      input.addEventListener("compositionend", end);
    };
    rebind();
    const detach = () => {
      unbind();
      clearTimeout(settling);
      this.views.delete(view);
      // The buffer stays in the bounded inactive set. A hidden tab needs
      // exact spans for history and selection, even without a mounted view.
      this.composing.delete(view);
      this.accept();
      this.save();
    };
    return { rebind, detach };
  }
  release() {
    this.unobserve?.();
    this.unobserve = undefined;
  }
  private send(changes: ChangeSet, except?: EditorView) {
    this.changed?.(this.base.id, changes);
    for (const view of this.views) {
      if (view === except) continue;
      view.dispatch({
        changes,
        annotations: [
          mirrored.of(true),
          isolateHistory.of("full"),
          Transaction.addToHistory.of(false),
        ],
      });
    }
  }
  edit(view: EditorView | undefined, changes: ChangeSet, next: Text) {
    this.content = next;
    this.merged = undefined;
    const delta = changes.desc;
    this.edits = this.edits?.composeDesc(delta) ?? delta;
    const after = this.following;
    if (after) after.edits = after.edits.composeDesc(delta);
    // Preserve leading whitespace in the editor until there is something
    // to save. The accumulated change still describes the whole first edit.
    if (!this.draft && !this.vault.entries.has(this.base.id) && !next.toString().trim()) {
      this.send(changes, view);
      return;
    }
    const draft = (this.draft = {
      ...(this.draft?.separate ? { separate: true } : {}),
      actor: this.vault.actor,
      order: this.vault.nextDraftOrder(),
      id: this.base.id,
      base: this.base,
      token: crypto.randomUUID(),
      at: Date.now(),
      text: next.toString(),
      edits: ranges(this.edits),
      after: after && { token: after.token, edits: ranges(after.edits) },
    });
    this.pendingIO = this.vault.saveDraft(draft);
    this.prepare?.();
    void this.pendingIO.then(
      () => {
        this.journalError = undefined;
      },
      (e) => {
        if (!this.journalError) this.problem(e);
        this.journalError = e;
      },
    );
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 280);
    this.deadline ??= setTimeout(() => this.save(), 1800);
    this.send(changes, view);
  }
  // The native editor acknowledges a batch only after this replica can
  // recover it. Coalesce durable CRDT checkpoints just as for web typing.
  async journaled() {
    if (!this.draft) return;
    try {
      await this.pendingIO;
    } catch {
      await this.flush();
    }
  }
  replace(text: string) {
    const changes = textChange(this.content.toString(), text);
    if (!changes.empty) this.edit(undefined, changes, changes.apply(this.content));
  }
  accept() {
    // Never replace an unfinished composition, nor treat unseen remote
    // insertions as deletions by local typing. The next idle checkpoint
    // merges with durable state using its own exact Loro base.
    if (this.busy || this.composing.size) return;
    const latest = this.vault.entries.get(this.base.id);
    if (!latest || latest === this.base) return;
    const edits =
      this.merged?.latest === latest ? this.merged.edits : this.vault.editsFrom?.(this.base);
    this.merged = undefined;
    // Replacing a line with the same text assigns new Loro character
    // IDs. Open views must map unseen edits and undo across it too.
    if (edits?.length || latest.text !== this.base.text) {
      const { changes, doc } = project(this.content, latest.text, edits);
      this.content = doc;
      this.send(changes);
    }
    this.base = latest;
    this.changedBase();
  }
  save() {
    void this.flush().catch(this.problem);
  }
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    clearTimeout(this.deadline);
    this.deadline = undefined;
    if (this.checkpoint) {
      await this.checkpoint;
      if (this.draft) return this.flush();
      return;
    }
    const draft = this.draft;
    if (!draft) return;
    const pending = this.pendingIO;
    // Track keystrokes during the write against both possible outcomes.
    // These are descriptions only, without another copy of the inserted text.
    const following = (this.following = {
      token: draft.token,
      edits: ChangeSet.empty(draft.text.length).desc,
    });
    this.checkpoint = (async () => {
      let entry = await this.write(draft);
      await pending?.catch(() => undefined);
      const commit = () => this.vault.commit([entry], { derivedFrom: this.base, draft });
      let saved: Entry | undefined;
      try {
        [saved] = await commit();
      } catch (error) {
        if (!(error instanceof PathConflict) || this.vault.entries.has(entry.id)) throw error;
        // Two windows may both have started with the same provisional
        // filename. Never overwrite the other note or strand this buffer.
        const suffix = " " + entry.id.slice(0, 8) + ".md";
        let path = entry.path.replace(/\.(md|markdown|txt)$/i, "") + suffix;
        if (this.vault.conflicts(path)) path = "Untitled" + suffix;
        entry = renameEntry(entry, path, this.vault.actor);
        [saved] = await commit();
        this.problem(Error("Name already in use. Saved as " + path + "."));
      }
      // A pull may finish while the editor waits for its checkpoint or
      // maps the merge. Use the current row and retry only the mapping.
      // Parked views still need the precise delta between concurrent edits.
      // A single prefix/suffix diff can erase an undo event in that gap.
      while (this.unobserve && this.draft === draft) {
        const latest = this.vault.entries.get(entry.id);
        if (!latest || latest.snapshot === entry.snapshot || this.vault.editsFrom?.(entry)) break;
        const edits = await incomingEdits(entry, latest).catch(() => undefined);
        if (this.vault.entries.get(entry.id) !== latest) continue;
        if (edits?.length && this.draft === draft) this.merged = { latest, edits };
        break;
      }
      this.base = entry;
      // Keep typing on our chain until all edits are durable. No
      // concurrent input may be cleared by an older acknowledgement.
      if (this.draft === draft) {
        this.draft = undefined;
        this.edits = undefined;
      } else if (this.draft) {
        this.draft = advanceDraft(this.draft, draft.token, entry);
        // If a folder conflict forked this draft, later keystrokes still
        // belong to the local text. They cannot edit the external original.
        if (saved && saved.id !== entry.id) this.draft.separate = true;
        this.edits = following.edits;
      }
      this.changedBase();
    })();
    try {
      await this.checkpoint;
    } catch (error) {
      if (error instanceof EngineUnavailable) this.retry();
      throw error;
    } finally {
      this.checkpoint = undefined;
      this.following = undefined;
      this.accept();
    }
    if (this.draft) return this.flush();
  }
}

const writerLock = (id: string) => "damai.writer." + id;
export class Documents {
  private writer = new WriterClient();
  private buffers = new Map<string, Buffer>();
  private observers = new Set<Observer>();
  observeChanges(listener: Observer) {
    this.observers.add(listener);
    return () => {
      this.observers.delete(listener);
    };
  }
  private changed: Observer = (file, changes) => {
    for (const fn of this.observers) fn(file, changes);
  };
  private release: () => void;
  private unlock?: () => void;
  private waiting = new Set<string>();
  private watches = new AbortController();
  private recovering?: Promise<number>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryDelay = 1000;
  private retryRecovery = false;
  constructor(
    private vault: NotesBackend,
    private problem: Problems,
    private write: Writer = vault.writeDraft ?? this.writer.write,
  ) {
    this.release = vault.subscribe((items) => {
      for (const item of items) this.buffers.get(item.id)?.accept();
    });
    if (typeof window !== "undefined") {
      // Every edit already starts its own durable journal transaction. On
      // pagehide a new worker request is too late and WebKit aborts the fetch.
      // Keep the normal idle timer in background tabs, flush on return and
      // let the next launch replay the journal after an immediate reload.
      window.addEventListener("online", this.reconnect);
      document.addEventListener("visibilitychange", this.save);
    }
  }
  // A failed engine load leaves the journal in place. A reconnect wakes
  // it immediately. A server restart or a transient fetch failure might
  // produce no online event, so use one backoff timer across all panes.
  private schedule = () => {
    if (this.retryTimer !== undefined) return;
    this.retryTimer = setTimeout(this.retry, this.retryDelay);
    this.retryDelay = Math.min(30000, this.retryDelay * 2);
  };
  private reconnect = () => {
    this.writer.reconnect();
    this.retry();
  };
  private retry = () => {
    if (this.retryTimer === undefined) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    const restore = this.retryRecovery && !this.recovering;
    if (restore) this.retryRecovery = false;
    void Promise.all([this.flush(), restore && this.recover()]).then(
      () => {
        if (this.retryTimer === undefined) this.retryDelay = 1000;
      },
      (e) => {
        if (!(e instanceof EngineUnavailable)) this.problem(e);
      },
    );
  };
  recover() {
    return (this.recovering ??= this.restoreDrafts().finally(() => {
      this.recovering = undefined;
      if (this.retryRecovery) this.schedule();
    }));
  }
  private watch(actor: string, locks: LockManager) {
    if (this.waiting.has(actor)) return;
    this.waiting.add(actor);
    const { signal } = this.watches;
    // Do not wait for another live writer to quit during startup.
    // Observe its eventual release and re-check the journal after this
    // recovery cycle, outside the lock itself.
    void locks
      .request(writerLock(actor), { signal }, () => {})
      .then(async () => {
        await this.recovering;
        this.waiting.delete(actor);
        if (!signal.aborted) await this.recover();
      })
      .catch((e) => {
        this.waiting.delete(actor);
        if (!signal.aborted) this.problem(e);
      });
  }
  private async restoreDrafts() {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    // A live tab owns its journal until it closes or crashes.
    if (locks && !this.unlock)
      await new Promise<void>((ready, reject) => {
        void locks
          .request(
            writerLock(this.vault.actor),
            () =>
              new Promise<void>((release) => {
                this.unlock = release;
                ready();
              }),
          )
          .catch(reject);
      });
    let recovered = 0;
    for (const candidate of await this.vault.candidates()) {
      if (candidate.actor === this.vault.actor) continue;
      const restore = async () => {
        const draft = await this.vault.claimDraft(
          candidate.actor,
          candidate.id,
          locks ? undefined : Date.now() - 120_000,
        );
        if (draft === "busy") {
          this.retryRecovery = true;
          return;
        }
        if (!draft) return;
        if (!draft.text.isWellFormed())
          throw Error("A draft contains an incomplete character. It remains on this device.");
        const latest = this.vault.entries.get(draft.id);
        const options = { draft, recovering: true };
        // A new tab's journal may have reached disk before its first
        // checkpoint. Its original ID and folder are still available.
        if (!latest && !draft.separate && !this.vault.conflicts(draft.base.path)) {
          const item = await this.write(draft);
          try {
            if ((await this.vault.commit([item], options)).length) recovered++;
            return;
          } catch (error) {
            // Another writer claimed the path after the check. Preserve
            // this draft in a separate recovery file instead.
            if (!(error instanceof StaleFile || error instanceof PathConflict)) throw error;
          }
        }
        const owned = locks && !draft.separate;
        const exact =
          owned &&
          latest &&
          latest.text === draft.base.text &&
          latest.snapshot === draft.base.snapshot;
        // Two independent moves can each leave the string unchanged.
        // Replay from our own base and let Loro merge into the latest
        // snapshot. An unresolved preceding checkpoint may already have
        // incorporated a prefix, so don't replay that ambiguous draft.
        const moved =
          owned &&
          !draft.after &&
          draft.edits?.length &&
          draft.base.text === draft.text &&
          latest?.text === draft.text;
        if (
          latest &&
          (exact || (latest.text === draft.text && (!latest.deleted || !draft.separate)))
        ) {
          const entry = exact || moved ? await this.write(draft) : latest;
          try {
            if ((await this.vault.commit([entry], { ...options, unchanged: [latest] })).length)
              recovered++;
            return;
          } catch (error) {
            if (!(error instanceof StaleFile)) throw error;
          }
        }
        // A preceding checkpoint or another tab could already include part
        // of this draft. Keep both versions rather than applying it twice.
        const path =
          "Recovered/" + displayName(draft.base.path) + " " + draft.token.slice(0, 8) + ".md";
        const copy = newNote(path, draft.text, this.vault.actor, draft.at);
        if ((await this.vault.commit([copy], options)).length) recovered++;
      };
      try {
        if (locks)
          await locks.request(writerLock(candidate.actor), { ifAvailable: true }, (lock) =>
            lock ? restore() : this.watch(candidate.actor, locks),
          );
        else if (Date.now() - candidate.at > 120_000) await restore();
        else this.retryRecovery = true;
      } catch (error) {
        // The journal survives a failed restore. Other drafts remain independent.
        if (error instanceof EngineUnavailable) this.retryRecovery = true;
        this.problem(error);
      }
    }
    return recovered;
  }
  // Read an unsaved draft without allocating an editor buffer for every page.
  readingText(entry: Entry) {
    const buffer = this.buffers.get(entry.id);
    return buffer?.busy || buffer?.open ? buffer.doc.toString() : entry.text;
  }
  get(entry: Entry) {
    let buffer = this.buffers.get(entry.id);
    if (!buffer) {
      buffer = new Buffer(
        this.vault,
        this.vault.entries.get(entry.id) ?? entry,
        this.write,
        this.problem,
        this.schedule,
        this.write === this.writer.write ? this.writer.prepare : undefined,
        this.changed,
      );
      if (this.buffers.size >= 18) {
        for (const [id, b] of this.buffers)
          if (!b.busy && !b.open) {
            b.release();
            this.buffers.delete(id);
            break;
          }
      }
      this.buffers.set(entry.id, buffer);
    }
    return buffer;
  }
  async restoreVersion(base: Entry, text: string) {
    const current = () =>
      !base.deleted &&
      base.kind === "note" &&
      this.vault.entries.get(base.id) === base &&
      this.get(base).matches(base);
    try {
      if (!current()) throw new StaleFile();
      // Prepare against the reviewed version without touching the live
      // editor or journal. Only a successful commit updates open panes.
      const next = await this.write({
        base,
        id: base.id,
        text,
        actor: this.vault.actor,
        at: Date.now(),
        token: crypto.randomUUID(),
      });
      const [restored] = await this.vault.commit([next], {
        unchanged: [base],
        derivedFrom: base,
        restore: current,
      });
      return restored;
    } catch (e) {
      if (!(e instanceof StaleFile)) throw e;
      await this.vault.refresh([base.id]);
      throw Error("This note changed. Reopen version history to review it.");
    }
  }
  get busy() {
    return Array.from(this.buffers.values()).some((v) => v.busy);
  }
  async flush() {
    // A second pane can dirty another buffer while a slower write is pending.
    do {
      await Promise.all([...this.buffers.values()].map((buffer) => buffer.flush()));
    } while (this.busy);
  }
  private save = () => {
    if (!document.hidden) void this.flush().catch(this.problem);
  };
  async close() {
    await this.recovering?.catch(this.problem);
    await this.flush();
    this.watches.abort();
    this.unlock?.();
    this.release();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    for (const buffer of this.buffers.values()) buffer.release();
    this.observers.clear();
    this.writer.close();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.reconnect);
      document.removeEventListener("visibilitychange", this.save);
    }
  }
}
