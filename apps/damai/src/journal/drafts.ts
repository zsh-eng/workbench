import type { Draft, Journal } from "./store";
import type { JournalEvent } from "./model";

export const documentKey = (row?: JournalEvent) => "document:" + (row?.message ?? "new");
export const entryKey = (row?: JournalEvent) => "message:" + (row?.message ?? "new");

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
  ) {
    this.saved = previous;
    this.value = previous;
  }
  get current() {
    return this.value;
  }
  write(text: string, title?: string, base?: string) {
    if (this.value?.text === text && this.value?.title === title && this.value?.base === base)
      return this.serial;
    const draft: Draft = {
      id: this.id,
      token: crypto.randomUUID(),
      updatedAt: Date.now(),
      text,
      title,
      base,
    };
    this.value = draft;
    return this.schedule(draft);
  }
  private schedule(draft: Draft) {
    const next = this.serial
      .catch(() => {})
      .then(async () => {
        if (this.value !== draft || this.saved === draft) return;
        await this.db.saveDraft(draft, { token: this.saved?.token });
        this.saved = draft;
      });
    this.serial = next;
    return next;
  }
  async flush() {
    if (this.value && this.value !== this.saved) await this.schedule(this.value);
    return this.saved;
  }
  // An explicit Send remains possible even after a conflicting draft.
  // The transaction will only clear the exact token it has written.
  async sending() {
    await this.serial.catch(() => {});
    return this.value;
  }
  cleared(previous?: Draft) {
    if (this.value === previous) this.value = undefined;
    if (this.saved === previous) this.saved = undefined;
  }
  async discard() {
    const current = await this.sending();
    if (current) await this.db.discard(current);
    this.cleared(current);
  }
}
