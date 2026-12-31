import { DraftChanged } from "./store";
import type { Draft, DraftDamage, Journal, Packed, Staged } from "./store";
import { sameReply, type JournalEvent, type JournalReply } from "./model";

export const documentKey = (row?: JournalEvent) => "document:" + (row?.message ?? "new");
export const entryKey = (row?: JournalEvent) => "message:" + (row?.message ?? "new");

// Never hand a partial album to the preview or the send path. An
// unavailable file still belongs to the draft when only its text changes.
export type UnavailableMedia = {
  body: Extract<Staged["body"], { kind: "photos" | "voice" }>;
  damage: DraftDamage[];
};

// Serialise just this writer's local drafts. A stale tab must not erase
// another tab’s draft when it sends or closes a message.
export class DraftWriter {
  private serial = Promise.resolve();
  private saved?: Draft;
  private value?: Draft;
  constructor(
    readonly db: Journal,
    readonly id: string,
    previous?: Draft,
    readonly base?: JournalEvent,
    readonly parents?: JournalEvent[],
    private media?: Staged | UnavailableMedia,
  ) {
    this.saved = previous;
    this.value = previous;
  }
  matches(row?: JournalEvent, parents?: JournalEvent[]) {
    if (this.base?.id !== row?.id) return false;
    // The chosen starting version matters even when two resolutions
    // acknowledge the same frontier in a different order.
    const seen = new Set(this.parents?.map((item) => item.id));
    return (
      seen.size === (parents?.length ?? 0) &&
      (!parents || parents.every((item) => seen.has(item.id)))
    );
  }
  get current() {
    return this.value;
  }
  get staged() {
    return this.media && "files" in this.media ? this.media : undefined;
  }
  get unavailable() {
    return this.media && "damage" in this.media ? this.media : undefined;
  }
  get needsRecheck() {
    return !!this.unavailable && this.value?.attachment !== this.unavailable.body;
  }
  attach(media?: Staged) {
    if (this.unavailable)
      return Promise.reject(Error("Check the missing attachment before adding another."));
    this.media = media;
    return this.write(this.value?.text ?? "");
  }
  replyTo(reply?: JournalReply) {
    if (this.base || this.id !== entryKey())
      return Promise.reject(Error("Finish the edit before replying."));
    return this.update(this.value?.text ?? "", undefined, undefined, reply);
  }
  write(text: string, title?: string, base: string | undefined = this.base?.id) {
    return this.update(text, title, base, this.value?.reply);
  }
  private update(
    text: string,
    title: string | undefined,
    base: string | undefined,
    reply?: JournalReply,
  ) {
    // A removal may be durable even if the following inspection failed.
    // A keystroke must never reattach the file the author just removed.
    const attachment = this.unavailable ? this.value?.attachment : this.media?.body;
    if (
      this.value?.text === text &&
      this.value?.title === title &&
      this.value?.base === base &&
      this.value.attachment === attachment &&
      sameReply(this.value.reply, reply)
    )
      return this.serial;
    const draft: Draft = {
      id: this.id,
      token: crypto.randomUUID(),
      updatedAt: Date.now(),
      text,
      attachment,
      ...(reply ? { reply } : {}),
      title,
      base,
      parents: this.parents?.map((r) => r.id),
    };
    this.value = draft;
    return this.schedule(draft);
  }
  private schedule(draft: Draft) {
    const next = this.serial
      .catch(() => {})
      .then(async () => {
        if (this.value !== draft || this.saved === draft) return;
        // A caption keystroke changes only the small record. The original
        // attachment is written once and stays private until Send.
        const files = this.saved?.attachment === draft.attachment ? undefined : this.staged?.files;
        await this.db.saveDraft(draft, { token: this.saved?.token }, files);
        this.saved = draft;
      });
    this.serial = next;
    return next;
  }
  async flush() {
    if (this.value && this.value !== this.saved) await this.schedule(this.value);
    else await this.serial;
    return this.saved;
  }
  // An explicit Send remains possible even after a conflicting draft.
  // The transaction will only clear the exact token it has written.
  async sending() {
    if (this.unavailable)
      throw Error("Restore or remove the unavailable attachment before sending.");
    // A failed save can leave the last durable version behind. Retire the
    // version we really wrote, never an unpersisted token or a newer tab's.
    const submitted = this.value;
    await this.serial.catch(() => {});
    const draft = this.saved;
    return {
      draft,
      // The saved token can be older than what this window is sending.
      reply: submitted?.reply,
      committed: () => {
        if (this.value === submitted) {
          this.value = undefined;
          this.media = undefined;
        }
        if (this.saved === draft) this.saved = undefined;
      },
    };
  }
  // Keep this writer's token in step with a repair, even if the next
  // read fails. A retry must not overwrite changes in another window.
  async repair(body: Draft["attachment"], files?: Packed[]) {
    const current = await this.flush();
    if (!current || !this.unavailable || this.current !== current || this.needsRecheck)
      throw Error("Reopen this draft to continue.");
    const next = {
      ...current,
      token: crypto.randomUUID(),
      updatedAt: Date.now(),
      attachment: body,
    };
    await this.db.saveDraft(next, { token: current.token, restore: true }, files);
    this.value = this.saved = next;
  }
  discard() {
    this.value = undefined;
    this.media = undefined;
    const next = this.serial
      .catch(() => {})
      .then(async () => {
        if (this.saved) await this.db.discard(this.saved);
        this.saved = undefined;
      });
    this.serial = next;
    return next;
  }
}

// Only a failed reopen or Send needs to verify all of the staged files.
export async function inspectUnsent(db: Journal, expected?: Draft) {
  const id = entryKey();
  const result = await db.inspectDraft(id);
  if (expected && (result.status === "gone" || result.draft.token !== expected.token))
    throw new DraftChanged("This draft changed in another window. Reopen Journal to see it.");
  if (result.status !== "damaged") return;
  const media = result.draft.attachment;
  if (!media || media.kind === "place" || result.draft.base)
    throw Error("This attachment belongs to another draft.");
  return new DraftWriter(db, id, result.draft, undefined, undefined, {
    body: media,
    damage: result.damage,
  });
}

// A draft belongs to the exact revision being changed. A different
// current head cannot adopt the writer’s unsent bytes. Reopening a
// partial conflict resolution keeps only the parents the author saw.
export async function resumeDraft(
  db: Journal,
  key: string,
  row?: JournalEvent,
  parents?: JournalEvent[],
) {
  const result = await db.resume(key).catch(async (error) => {
    if (key === entryKey()) {
      const damaged = await inspectUnsent(db);
      if (damaged) return damaged;
      // A concurrent replacement may have completed during inspection.
      return db.resume(key);
    }
    throw error;
  });
  if (result instanceof DraftWriter) return result;
  const { draft: previous, staged } = result;
  if (!previous) return new DraftWriter(db, key, undefined, row, parents);
  const read = async (id: string) => {
    const found = await db.event(id);
    if (!found || !row || found.message !== row.message)
      throw Error("The original entry for this draft is unavailable.");
    return found;
  };
  const base = previous.base ? await read(previous.base) : undefined;
  // A peer can resolve a conflict with another kind of short entry.
  // Keep the original draft available for review without crossing the
  // separate Markdown/short-entry editor boundary.
  if (
    !!base !== !!row ||
    (base && row && (base.body.kind === "document") !== (row.body.kind === "document"))
  )
    throw Error("This draft belongs to another entry.");
  const seen = previous.parents?.length ? await Promise.all(previous.parents.map(read)) : undefined;
  return new DraftWriter(db, key, previous, base, seen, staged);
}

// Intentionally start again from the selected revision. An older draft may
// be the only readable text on this device until the source arrives. Never
// retire it on a failed open or after another tab has taken ownership.
export async function replaceDraft(
  writer: DraftWriter,
  row: JournalEvent,
  parents?: JournalEvent[],
) {
  const { db, id, current } = writer;
  if (!current || writer.base?.message !== row.message)
    throw Error("This draft belongs to another entry.");
  if (row.body.kind === "document") await db.markdown(row);
  if (!(await db.discard(current)))
    throw Error("This draft changed in another window. Open the entry again.");
  return new DraftWriter(db, id, undefined, row, parents);
}

// CodeMirror works with logical lines. Keep the exact source for export,
// title-only saves, and Undo. A document with one newline convention keeps
// that convention when edited. Newly typed mixed-ending text uses LF.
export function journalSource(source: string) {
  if (!source.includes("\r")) return (text: string) => text;
  const normalized = source.replace(/\r\n?/g, "\n");
  const first = source.match(/\r\n?|\n/)?.[0];
  const separator =
    first && first !== "\n" && normalized.replaceAll("\n", first) === source ? first : "\n";
  return (text: string) =>
    text === normalized ? source : separator === "\n" ? text : text.replaceAll("\n", separator);
}
