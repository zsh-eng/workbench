import type { Library } from "../library";
import { noteFiles } from "../model";
import { message } from "../library";
import { Writing } from "./document";
import { editor, type Editor } from "./editor";
import type { Draft, Target } from "./drafts";
import { openWriting, persist } from "./replica";
import { editable } from "./render";
import { insertImages } from "./pictures";
import type { DraftImage } from "./attachments";

export type Status = "Saved" | "Draft" | "Saving…" | "Unsaved";
export type Callbacks = {
  mode: (value: string) => void;
  status: (value: Status) => void;
  words: (value: number) => void;
  finish: (id?: string) => void;
  error: (reason: string) => void;
  notice: (reason: string) => void;
  blank: (value: boolean) => void;
  pick: () => void;
  preview: (text: string | undefined) => void;
};
export type Options = { source: boolean; vim: boolean };
export async function openDraft(library: Library, target: Target, paperId: string) {
  if (target.draft) {
    const draft = await library.raw.table<Draft>("noteDrafts").get(target.draft.id);
    if (
      !draft ||
      draft.revision !== target.draft.revision ||
      draft.paperId !== paperId ||
      (!target.creating && draft.noteId !== target.id)
    )
      throw Error("This draft is no longer available.");
    return Writing.open("", draft.state);
  }
  return target.creating
    ? Writing.open("")
    : openWriting(library, target.id, (note, raw) => editable(library, note, raw));
}

// React owns the controls. Keystrokes, selections and document changes live
// in CodeMirror. A private draft outlives the view until saving succeeds.
export class Session {
  readonly editor: Editor;
  readonly images: Map<string, DraftImage>;
  private unwatch: () => void;
  private startNew: boolean;
  private draftKey: string;
  private revision = "";
  private checkpointed = "";
  private retired = false;
  private draftWrite: Promise<unknown> = Promise.resolve();
  private input: EventTarget;
  private compositionTimer?: number;
  private get composing() {
    return this.editor.view.compositionStarted;
  }
  private compositionEnd = () => {
    // CodeMirror may still have a final DOM mutation to apply after the end
    // event. Don't move the composing text while that change is settling.
    clearTimeout(this.compositionTimer);
    this.compositionTimer = window.setTimeout(() => {
      this.compositionTimer = undefined;
      this.receive();
      if (this.revision) this.plan();
    }, 20);
  };
  private checkpointTimer?: number;
  private timer?: number;
  private reviewTimer?: number;
  private jobs = Promise.resolve();
  private closeRequested = false;
  private failed = false;
  private detached = false;
  private warn = (e: BeforeUnloadEvent) => {
    if (this.failed && this.revision) {
      e.preventDefault();
      e.returnValue = true;
    }
  };
  private isEmpty = false;
  private previewing = false;
  showPreview(enabled: boolean) {
    this.previewing = enabled;
    this.callbacks.preview(enabled ? this.editor.view.state.doc.toString() : undefined);
  }

  constructor(
    root: HTMLElement,
    private library: Library,
    private value: Writing,
    private target: Target,
    private paperId: string,
    options: Options,
    private callbacks: Callbacks,
  ) {
    this.images = new Map(target.draft?.images?.map((file) => [file.id, file]));
    this.startNew = target.creating;
    this.draftKey = crypto.randomUUID();
    this.editor = editor(
      root,
      value,
      {
        save: (close) => this.save(close),
        quit: () => this.close(),
        changed: (local, instant) => this.changed(local, instant),
        notice: callbacks.notice,
        mode: callbacks.mode,
        links: library.snapshot,
        pick: callbacks.pick,
        media: { library, paperId, drafts: this.images },
        images: (files, at) => this.addImages(files, at),
      },
      options.source,
      options.vim,
      target.draft?.selection,
    );
    const content = this.editor.view.contentDOM as HTMLElement & { editContext?: EventTarget };
    this.input = content.editContext ?? content;
    this.input.addEventListener("compositionend", this.compositionEnd);
    this.updateEmpty();
    this.review();
    callbacks.status(target.creating ? "Draft" : "Saved");
    if (target.draft) this.changed(true);
    this.unwatch = library.subscribe(this.receive);
    this.receive();
    this.library.retiring.add(this.retire);
    this.library.beforeLeave = this.beforeLeave;
    window.addEventListener("pagehide", this.checkpoint);
    window.addEventListener("beforeunload", this.warn);
    document.addEventListener("visibilitychange", this.onVisibility);
  }
  private enqueue(op: () => Promise<void>) {
    this.jobs = this.jobs.then(op).catch((e) => {
      this.closeRequested = false;
      if (!this.retired) {
        this.callbacks.error(message(e));
        this.callbacks.status("Unsaved");
      }
    });
  }
  private ready = () =>
    !this.retired && !this.detached && !this.composing && this.compositionTimer === undefined;
  private receive = () => {
    if (this.startNew || !this.ready()) return;
    const snapshot = this.library.snapshot();
    if (!snapshot.notes.some((n) => n.id === this.target.id)) {
      // A local save can lead the rendered snapshot. Confirm the actual
      // tombstone, then retain the open text under a fresh recovery key.
      this.enqueue(async () => {
        if (this.retired || this.detached) return;
        const row = await this.library.raw
          .table<{ id: string; isDeleted?: boolean }>("notes")
          .get(this.target.id);
        if (!row?.isDeleted || this.retired) return;
        this.detached = true;
        clearTimeout(this.timer);
        this.closeRequested = false;
        if (!this.isEmpty) {
          this.revision = crypto.randomUUID();
          this.checkpoint();
        }
        this.callbacks.status("Draft");
        this.callbacks.error(
          "This note was removed elsewhere. Keep the draft to recover it as a new note.",
        );
      });
      return;
    }
    // Each writer publishes a self-contained history. Keep the edits already
    // in this document and merge every complete revision, even while another
    // writer's file is still in transit.
    const heads = snapshot.noteHeads.filter(
      (h) =>
        h.noteId === this.target.id &&
        this.value.needs(h) &&
        noteFiles(h).every((file) => snapshot.available.has(file.id)),
    );
    if (!heads.length) return;
    this.enqueue(async () => {
      if (!this.ready()) return;
      await this.value.receive(this.library, heads, {
        ready: this.ready,
        update: this.editor.incoming,
      });
      // A transient read failure may have shown "Unsaved" on a clean note.
      if (this.ready() && !this.revision) {
        this.callbacks.error("");
        this.callbacks.status("Saved");
      }
    });
  };
  addImages(files: File[], at?: number) {
    if (this.retired) return;
    try {
      insertImages(this.editor.view, files, this.images, at);
      if (files.length)
        this.callbacks.notice(
          "Saved images stay in the paper’s files even if you remove the link.",
        );
    } catch (error) {
      this.callbacks.notice(message(error));
    }
  }
  attachments() {
    if (!this.images.size) return [];
    const text = this.value.value();
    return Array.from(this.images.values()).filter((file) =>
      text.includes("papers-image:" + file.id),
    );
  }
  private updateEmpty() {
    const doc = this.editor.view.state.doc;
    const blank = !doc.length || (doc.length < 2000 && !doc.toString().trim());
    if (blank !== this.isEmpty) {
      this.isEmpty = blank;
      this.callbacks.blank(blank);
    }
  }
  private review() {
    const text = this.editor.view.state.doc.toString();
    const word = /\S+/gu;
    let count = 0;
    while (word.test(text)) count++;
    this.callbacks.words(count);
    if (this.previewing) this.callbacks.preview(text);
  }
  private changed(local: boolean, instant = false) {
    this.updateEmpty();
    clearTimeout(this.reviewTimer);
    this.reviewTimer = window.setTimeout(() => this.review(), this.previewing ? 110 : 320);
    if (!local) return;
    const first = !this.revision;
    if (first) this.callbacks.status("Draft");
    this.revision = crypto.randomUUID();
    if ((first || instant || this.isEmpty) && !this.composing) this.checkpoint();
    else if (!this.checkpointTimer) this.checkpointTimer = window.setTimeout(this.checkpoint, 150);
    this.plan();
  }
  private plan() {
    clearTimeout(this.timer);
    if (!this.isEmpty && !this.composing && !this.detached)
      this.timer = window.setTimeout(() => this.save(false), 1600);
  }
  private onVisibility = () => {
    if (document.hidden) this.checkpoint();
  };
  private checkpoint = () => {
    clearTimeout(this.checkpointTimer);
    this.checkpointTimer = undefined;
    if (!this.revision || this.revision === this.checkpointed) return;
    const revision = this.revision;
    const { anchor, head } = this.editor.view.state.selection.main;
    const draft: Draft | undefined = this.isEmpty
      ? undefined
      : {
          id: this.draftKey,
          creating: this.startNew,
          noteId: this.target.id,
          paperId: this.paperId,
          revision: this.revision,
          savedAt: Date.now(),
          preview: this.editor.view.state.sliceDoc(0, 156),
          state: this.value.draft(),
          images: this.attachments(),
          selection: { anchor, head },
          notebook: this.target.notebook,
        };
    this.checkpointed = revision;
    this.draftWrite = this.library.raw
      .transaction("rw", { name: "noteDrafts" }, async (tx) => {
        const drafts = tx.table<Draft>("noteDrafts");
        // Undoing the first insert must retire the old draft, including
        // its pictures. This random key belongs only to this open editor.
        if (draft) await drafts.put(draft);
        else await drafts.delete(this.draftKey);
        // A resumed editor owns a fresh key. Retire only the exact recovery
        // revision it read, never an in-progress edit in another tab.
        const source = this.target.draft;
        if (source && (await drafts.get(source.id))?.revision === source.revision)
          await drafts.delete(source.id);
      })
      .then(() => {
        if (this.revision === revision) this.failed = false;
      })
      .catch((e) => {
        if (this.checkpointed !== revision) return;
        this.checkpointed = "";
        if (!this.retired && this.revision) {
          this.failed = true;
          this.callbacks.status("Unsaved");
          this.callbacks.error(
            draft
              ? "Local draft failed. Download Markdown and any unsaved images before leaving. " +
                  message(e)
              : "Could not clear the previous draft. " + message(e),
          );
        }
      });
  };
  private async clear(revision?: string) {
    await this.library.raw.transaction("rw", { name: "noteDrafts" }, async (tx) => {
      const drafts = tx.table<Draft>("noteDrafts");
      const current = await drafts.get(this.draftKey);
      if (current && (!revision || current.revision === revision))
        await drafts.delete(this.draftKey);
    });
  }
  save(close: boolean) {
    if (this.retired || this.composing || this.isEmpty) return;
    clearTimeout(this.timer);
    if (this.detached) {
      if (close) this.keepDraft();
      return;
    }
    this.closeRequested ||= close;
    this.enqueue(async () => {
      if (this.retired || this.composing) return;
      const key = this.revision;
      if (key) {
        this.checkpoint();
        if (this.value.value() !== this.editor.view.state.doc.toString())
          throw Error(
            "Your text is out of step with its history. Copy it before reopening the draft.",
          );
        const pictures = this.attachments();
        const isolated = this.value.fork();
        const pending = window.setTimeout(() => {
          if (!this.retired) this.callbacks.status("Saving…");
        }, 250);
        try {
          const revision = await persist(
            this.library,
            this.target.id,
            isolated,
            this.startNew ? this.paperId : undefined,
            true,
            this.target.notebook,
            pictures,
          );
          this.value.acknowledge(revision, isolated);
          for (const picture of pictures) this.images.delete(picture.id);
          this.startNew = false;
          await this.clear(key);
        } finally {
          clearTimeout(pending);
          isolated.dispose();
        }
        if (this.retired) return;
        this.receive();
        if (key !== this.revision) {
          this.callbacks.status("Draft");
          if (this.closeRequested) this.save(true);
          return;
        }
        this.revision = "";
        this.failed = false;
        this.callbacks.error("");
        this.callbacks.status("Saved");
      }
      if (this.closeRequested) this.callbacks.finish(this.target.id);
    });
  }
  close() {
    if (this.retired || this.composing) return;
    if (!this.isEmpty) return this.save(true);
    clearTimeout(this.timer);
    // An untouched composer has never written a draft. Close in the input
    // event so a second keyboard command cannot hit the outgoing dialog.
    if (!this.revision) return this.callbacks.finish(this.startNew ? undefined : this.target.id);
    this.enqueue(async () => {
      if (!this.isEmpty || this.retired) return;
      const key = this.revision;
      await this.clear();
      if (this.revision !== key) return;
      this.revision = "";
      if (!this.retired) this.callbacks.finish(this.startNew ? undefined : this.target.id);
    });
  }
  private beforeLeave = async () => {
    if (this.retired || !this.revision) return true;
    const key = this.revision;
    this.checkpoint();
    await this.draftWrite;
    if (this.retired || !this.revision) return true;
    if (this.revision !== key) return false;
    if (this.checkpointed === key && !this.failed) return true;
    return window.confirm(
      "Papers could not keep this draft. Leave without saving? Cancel to download Markdown and any unsaved images.",
    );
  };
  private retire = () => {
    this.checkpoint();
    return this.draftWrite;
  };
  keepDraft() {
    clearTimeout(this.timer);
    this.closeRequested = false;
    this.enqueue(async () => {
      if (this.retired || this.composing) return;
      const key = this.revision;
      if (!key) return this.callbacks.finish();
      this.checkpoint();
      await this.draftWrite;
      const stored = await this.library.raw.table<Draft>("noteDrafts").get(this.draftKey);
      if (this.retired || this.revision !== key) return;
      if (stored?.revision !== key) {
        this.checkpointed = "";
        this.failed = true;
        throw Error(
          "This draft could not be saved. Download Markdown and any unsaved images before leaving.",
        );
      }
      this.callbacks.finish();
    });
  }
  destroy() {
    this.library.retiring.delete(this.retire);
    if (this.library.beforeLeave === this.beforeLeave) this.library.beforeLeave = undefined;
    this.checkpoint();
    this.retired = true;
    clearTimeout(this.timer);
    clearTimeout(this.reviewTimer);
    clearTimeout(this.compositionTimer);
    this.input.removeEventListener("compositionend", this.compositionEnd);
    this.unwatch();
    window.removeEventListener("pagehide", this.checkpoint);
    window.removeEventListener("beforeunload", this.warn);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.editor.destroy();
    void this.jobs.finally(() => this.value.dispose());
  }
}
