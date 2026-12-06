import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { diffsOfPatch, quoteOf } from "../shared/diff-lines";
import { frontMatter } from "../shared/front-matter";
import { commentTime, type CommentAnchor } from "../shared/markdown-comments";
import type { Note, ReviewResponse } from "../shared/protocol";
import { carriedThreads, writeReviewFile, type CarriedThread } from "../shared/review-file";
import { agentName, handoffTargets, type SavedReview } from "../shared/saved-review";
import { HostError } from "./runtime/errors";

/**
 * A review as one Markdown file (`shared/review-file.ts`), in the state
 * folder: `review-files/<review id>.md`.
 *
 * The file is written when it is first asked for, from the saved review: its
 * guide, its changed files, and the comments that the review has as notes.
 * From then on the file is the place of its comments: the window writes a
 * new text of it, and an agent edits it. When the review gets a new version,
 * the file is written again from the new guide, and it keeps the threads that
 * a person wrote, answered or resolved.
 *
 * The saved review's own record is not changed by any of this.
 */

export interface ReviewFileState {
  text: string;
  /** Names the text: a write says which text it changes. */
  hash: string;
  /** Where the file is, for an agent to read and edit. */
  path: string;
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);
/** The longest text of a review file that the host writes. */
export const MAX_REVIEW_FILE = 4 * 1024 * 1024;

export class ReviewFiles {
  /** The work on each file, one at a time. */
  private pending = new Map<string, Promise<unknown>>();
  constructor(private readonly directory: string) {}

  path(id: string) {
    if (!/^r_[a-f0-9]{24}$/.test(id))
      throw new HostError("review-not-found", "This review does not exist.", 404);
    return join(this.directory, `${id}.md`);
  }

  private serial<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (this.pending.get(id) ?? Promise.resolve()).then(work, work);
    const settled = next.catch(() => undefined);
    this.pending.set(id, settled);
    void settled.then(() => {
      if (this.pending.get(id) === settled) this.pending.delete(id);
    });
    return next;
  }

  private async load(id: string): Promise<ReviewFileState | undefined> {
    const path = this.path(id);
    const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    return text === undefined ? undefined : { text, hash: hashOf(text), path };
  }

  private async store(id: string, text: string): Promise<ReviewFileState> {
    const path = this.path(id);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    // A reader sees the old text or the new one, never a part.
    const draft = join(this.directory, `.${id}-${randomUUID()}.tmp`);
    try {
      await writeFile(draft, text, { mode: 0o600 });
      await rename(draft, path);
    } finally {
      await rm(draft, { force: true });
    }
    return { text, hash: hashOf(text), path };
  }

  /**
   * The file. `make` gets the text that the file has, if any, and gives the
   * text to write, or nothing when the file's text is of the current version.
   */
  ensure(
    id: string,
    make: (before: string | undefined) => Promise<string | undefined>,
  ): Promise<ReviewFileState> {
    return this.serial(id, async () => {
      const before = await this.load(id);
      const text = await make(before?.text);
      if (text === undefined && before) return before;
      if (text === undefined)
        throw new HostError("review-file-missing", "This review has no file.", 404);
      return text === before?.text ? before : this.store(id, text);
    });
  }

  /** A new text of the file, in place of the text that `hash` names. */
  write(id: string, text: string, hash: string, beforeCommit?: () => void) {
    return this.serial(id, async () => {
      const before = await this.load(id);
      if (!before) throw new HostError("review-file-missing", "This review has no file.", 404);
      if (before.hash !== hash)
        throw new HostError(
          "stale-review-file",
          "The review's file changed. Read it again before you write it.",
          409,
        );
      beforeCommit?.();
      return this.store(id, text);
    });
  }
}

/** The version of a review that its newest hand-off made, from 1. */
export const reviewVersion = (saved: Pick<SavedReview, "iterations">) =>
  Math.max(1, saved.iterations?.length ?? 1);

/** The comparison of the newest version that the review file shows: its first own one. */
export function reviewFileTarget(saved: Pick<SavedReview, "targets" | "iterations">) {
  const own = handoffTargets(saved);
  const current = saved.iterations?.at(-1)?.targetIds;
  return (current && own.find((target) => current.includes(target.id))) ?? own.at(-1);
}

const short = (id: string) => (/^[0-9a-f]{12,}$/.test(id) ? id.slice(0, 7) : id);
/** An end of a range, as a field has it: `main @ 9f3e85d`, or the name or the ID alone. */
const endpoint = (name: string | undefined, id: string) =>
  name && id && name !== id ? `${name} @ ${short(id)}` : name || short(id);

/** True when `before`, the text that the file has, is of the review's current version. */
export const reviewFileIsCurrent = (
  saved: Pick<SavedReview, "iterations">,
  before: string | undefined,
) => before !== undefined && Number(frontMatter(before)?.fields.version) === reviewVersion(saved);

/** The review's notes as threads: a comment and its replies, on the comment's line. */
function threadsOfNotes(
  notes: readonly Note[],
  quote: (anchor: CommentAnchor) => string | undefined,
): CarriedThread[] {
  const message = (note: Note) => ({
    author: note.author ? agentName(note.author) : "You",
    at: commentTime(new Date(note.createdAt)),
    body: note.text,
  });
  return notes
    .filter((note) => !note.parentId)
    .map((note, at): CarriedThread => {
      const anchor: CommentAnchor = {
        path: note.path,
        line: note.line,
        ...(note.endLine !== undefined && note.endLine > note.line
          ? { endLine: note.endLine }
          : {}),
        ...(note.side === "old" ? { side: "old" as const } : {}),
      };
      const code = quote(anchor);
      return {
        id: `c${at + 1}`,
        resolved: false,
        anchor,
        ...(code === undefined ? {} : { quote: code }),
        messages: [
          // A comment that answers one of the guide's starts with the guide's.
          ...(note.guideComment
            ? [{ author: note.guideComment.author, at: "", body: note.guideComment.text }]
            : []),
          message(note),
          ...notes
            .filter((reply) => reply.parentId === note.id)
            .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
            .map(message),
        ],
      };
    });
}

/**
 * The text of a review's file, or nothing when `before`, the text that the
 * file has, is of the review's current version. `notes` are the comments
 * that the review has outside the file: they go into its first text only.
 */
export function reviewFileText(
  saved: SavedReview,
  review: Pick<ReviewResponse, "files" | "patch">,
  notes: readonly Note[],
  before?: string,
): string | undefined {
  if (reviewFileIsCurrent(saved, before)) return undefined;
  const version = reviewVersion(saved);
  const target = reviewFileTarget(saved);
  const guide = saved.iterations?.at(-1)?.guide ?? saved.guide;
  const author = saved.session ? agentName(saved.session) : "Agent";
  const diffs = diffsOfPatch(review.patch);
  const quote = (anchor: CommentAnchor) => {
    const file = diffs.get(anchor.path);
    return file && quoteOf(file, anchor.side ?? "new", anchor.line, anchor.endLine);
  };
  return writeReviewFile({
    title: saved.pullRequestTitle ?? saved.title,
    fields: {
      review: saved.id,
      version: String(version),
      repo: target && basename(target.repo),
      base: target && endpoint(target.names?.base, target.base),
      head: target && endpoint(target.names?.head, target.head),
    },
    ...(guide ? { guide } : {}),
    files: review.files.map((file) => file.path),
    author,
    ...(guide ? { at: commentTime(new Date(guide.updatedAt)) } : {}),
    quote,
    threads: before === undefined ? threadsOfNotes(notes, quote) : carriedThreads(before, author),
  });
}
