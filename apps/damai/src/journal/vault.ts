import type { VaultBackend, VaultFile } from "../vault/backend";
import { localDay, type JournalEvent, type ObjectRef } from "./model";
import { attachments, dailyMarkdown, dailyPath, documentPath } from "./projection";
import { Journal, packMarkdown, type Draft, type Head } from "./store";
import { summaryText } from "./stream";

export type JournalFolder = "Documents" | "Daily" | "Attachments";
export type JournalFile = VaultFile & { title: string } & (
    | { kind: "document"; head: Head }
    | { kind: "day"; day: string }
    | { kind: "attachment"; ref: ObjectRef }
  );

const dayLength = 86400000;
const maxOffset = 14 * 3600000;

// This is a separate mount, never a child of a Notes vault. The store owns
// revisions, recovery and replication. Paths and generated days are disposable.
export class JournalVault implements VaultBackend<JournalFile, JournalFolder> {
  readonly key = "journal";
  private constructor(readonly journal: Journal) {}

  static async open(name?: string) {
    return new JournalVault(await Journal.open(name));
  }
  close() {
    this.journal.close();
  }
  subscribe(changed: () => void) {
    // A downloaded object does not change any file descriptor. Only
    // invalidate folders when a head changes, even during a large restore.
    return this.journal.subscribe(({ messages }) => {
      if (messages.length) changed();
    });
  }

  async list(folder?: JournalFolder, signal?: AbortSignal) {
    const files = new Map<string, JournalFile>();
    await this.journal.scanHeads(
      (head) => {
        const { event } = head;
        const { body, message, editedAt: updatedAt } = event;
        if ((!folder || folder === "Documents") && body.kind === "document") {
          files.set(message, {
            id: message,
            kind: "document",
            head,
            title: body.title,
            path: documentPath(event),
            updatedAt,
          });
        }
        if (!folder || folder === "Daily") {
          const day = localDay(event),
            path = dailyPath(day);
          const prior = files.get(path);
          if (!prior || prior.updatedAt < updatedAt)
            files.set(path, { id: path, kind: "day", day, path, title: day, updatedAt });
        }
        if (!folder || folder === "Attachments") {
          for (const [index, { path, ref }] of attachments(event).entries()) {
            const title = body.kind === "photos" ? body.photos[index].name.trim() : "";
            files.set(path, {
              id: path,
              kind: "attachment",
              path,
              ref,
              title: title || (body.kind === "voice" ? "Voice recording" : "Photo"),
              updatedAt,
            });
          }
        }
      },
      {
        kinds:
          folder === "Documents"
            ? ["document"]
            : folder === "Attachments"
              ? ["photos", "voice"]
              : undefined,
        signal,
      },
    );
    const order = (file: JournalFile) =>
      file.kind === "document"
        ? file.head.event.createdAt
        : file.kind === "day"
          ? Date.parse(file.day)
          : file.updatedAt;
    return [...files.values()].sort((a, b) => order(b) - order(a) || b.id.localeCompare(a.id));
  }

  async read(file: JournalFile) {
    if (file.kind === "document")
      return new Blob([await this.markdown(file.head.event)], { type: "text/markdown" });
    if (file.kind === "attachment") {
      const data = await this.journal.object(file.ref);
      if (!data) throw Error("The original file hasn’t downloaded yet.");
      return file.path.endsWith(".bin")
        ? data.slice(0, data.size, "application/octet-stream")
        : data;
    }
    // An offset is part of the original capture, even after travel or edits.
    const start = Date.parse(file.day);
    const events: JournalEvent[] = [];
    await this.journal.scanHeads(
      ({ event }) => {
        if (localDay(event) === file.day) events.push(event);
      },
      { from: start - maxOffset, until: start + dayLength + maxOffset },
    );
    return new Blob([dailyMarkdown(file.day, events)], { type: "text/markdown" });
  }

  markdown(revision: JournalEvent) {
    return this.journal.markdown(revision);
  }

  async history(message: string) {
    const [head, rows] = await Promise.all([
      this.journal.head(message),
      this.journal.versions(message),
    ]);
    if (head) return { rows, tips: rows.filter((row) => head.tips.includes(row.id)) };
  }

  // Hash before claiming a draft. The writer can still cancel a checkpoint
  // if the editor changed while packing. Never substitute the latest head
  // for the exact revision(s) the author saw.
  async prepareDocument(title: string, text: string, parents: readonly JournalEvent[]) {
    const packed = await packMarkdown(text);
    return (draft?: Draft, requireDraft = false) =>
      this.journal.send(
        {
          kind: "document",
          file: packed.ref,
          title: title.trim() || "Untitled",
          text: summaryText(text),
        },
        { files: [packed], parents, draft, requireDraft },
      );
  }
}
