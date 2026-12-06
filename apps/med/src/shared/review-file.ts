import { matchGuidePaths } from "./guide-paths";
import {
  readComments,
  writeThread,
  type CommentAnchor,
  type CommentThread,
} from "./markdown-comments";
import type { SavedGuide } from "./review-guide";

/**
 * A review as one Markdown file.
 *
 * The file is prose with `diff` code blocks between. A block does not hold
 * the diff: it names the files, one path a line, and the page draws their
 * diffs from the review's comparison. So the file stays small, an agent
 * reads and edits it as any Markdown, and a renderer that does not know Med
 * shows the paths.
 *
 *     ---
 *     repo: workbench
 *     base: main @ 9f3e85d
 *     head: thread-store @ 4c1a9f2
 *     ---
 *
 *     # One file for each thread
 *
 *     The host kept every thread in one JSON file.
 *
 *     ## The store writes one file
 *
 *     ```diff
 *     src/host/thread-store.ts
 *     ```
 *
 *     [^c1]
 *
 *     [^c1]: src/host/thread-store.ts:45 · **You** · 6 Dec 10:05
 *         > await rename(draft, file);
 *
 *         Is the rename one step?
 *
 * A comment on a line of a diff is a comment on the block
 * (`markdown-comments.ts`) that names the file and the line. Every function
 * here is pure. The host writes the file (`host/review-files.ts`), and the
 * v2 window draws it (`v2/behaviors/review-file.ts`).
 */

type Guide = Pick<SavedGuide, "summary" | "segments">;
type GuideComment = NonNullable<Guide["segments"][number]["comments"]>[number];

export interface ReviewFileSource {
  title: string;
  /**
   * The fields at the start of the file, in their order. One without a value
   * is left out, and so is one whose name is not a word (`repo`, `pull-request`).
   */
  fields?: Readonly<Record<string, string | undefined>>;
  guide?: Guide;
  /**
   * The paths of the changed files, in the diff's order. A path that a line
   * cannot hold (a line end, a fence, a space at its end) is left out.
   */
  files: readonly string[];
  /** Who wrote the guide and its comments, and when, as the file says it. */
  author?: string;
  at?: string;
  /** The code at a line of the diff, for a comment's quote. */
  quote?: (anchor: CommentAnchor) => string | undefined;
  /**
   * Threads that the review has already: the reader's comments, and those of
   * an earlier text of the file (`carriedThreads`). Each keeps its id. One on
   * a line of a file is on the first block that names the file; another has
   * no place in the text, and the page shows it after the text.
   */
  threads?: readonly CarriedThread[];
}

export type CarriedThread = Pick<
  CommentThread,
  "id" | "resolved" | "anchor" | "quote" | "messages"
>;

/**
 * The threads of an earlier text of a review's file that a new text keeps:
 * those that a person wrote, answered or resolved. A comment of the guide
 * that nobody answered goes: the new guide has its own. A thread on words of
 * the old prose keeps no place, because the new guide has other words.
 */
export function carriedThreads(before: string, guideAuthor: string): CarriedThread[] {
  return readComments(before)
    .threads.filter(
      (thread) =>
        thread.resolved || thread.messages.length > 1 || thread.messages[0]?.author !== guideAuthor,
    )
    .map(({ id, resolved, anchor, quote, messages }) => ({
      id,
      resolved,
      ...(anchor ? { anchor } : {}),
      ...(quote === undefined ? {} : { quote }),
      messages,
    }));
}

// Plain words: a thread's one line shows the start of its first message as it is written.
const KIND: Record<GuideComment["kind"], string> = {
  note: "",
  suggestion: "Suggestion: ",
  risk: "Risk: ",
  question: "Question: ",
};

/** A line of a block that is a line of a patch, and not a path. */
const PATCH_LINE = /^(?:[+\-@\\\s]|diff |index |Binary )/;
/** A path that a line of a block can hold: one line, no fence, no space at its end. */
const writable = (path: string) => path.trim() !== "" && !/[\n\r]|```|\s$/.test(path);
/** A path as a line of a block. One that reads as a patch (`+page.ts`, `@types/…`) starts with `./`. */
const pathLine = (path: string) =>
  PATCH_LINE.test(path) || path.startsWith("./") ? `./${path}` : path;

/** The review as the text of its file. */
export function writeReviewFile(source: ReviewFileSource): string {
  const files = source.files.filter(writable);
  const out: string[] = [];
  const fields = Object.entries(source.fields ?? {}).filter(
    (field): field is [string, string] =>
      /^[A-Za-z][\w-]*$/.test(field[0]) && Boolean(field[1]?.trim()),
  );
  if (fields.length > 0)
    out.push(
      "---",
      ...fields.map(([name, value]) => `${name}: ${value.replace(/\s+/g, " ").trim()}`),
      "---",
      "",
    );
  out.push(`# ${source.title.replace(/\s+/g, " ").trim()}`, "");
  if (source.guide?.summary?.trim()) out.push(source.guide.summary.trim(), "");

  const threads: string[] = [];
  const carried = [...(source.threads ?? [])];
  // The guide's comments take ids above every thread that the review has.
  let ids = Math.max(0, ...carried.map((thread) => Number(/^c(\d+)$/.exec(thread.id)?.[1] ?? 0)));
  const shown = new Set<string>();
  const diff = (paths: readonly string[], comments: readonly GuideComment[] = []) => {
    if (paths.length > 0) out.push("```diff", ...paths.map(pathLine), "```", "");
    const marks: string[] = [];
    for (const comment of comments) {
      const id = `c${++ids}`;
      marks.push(`[^${id}]`);
      // A thread is on a line of this block's diffs. A comment on a file of
      // another block, or on no line, says its place in its words.
      const here = matchGuidePaths(comment.file, paths, (file) => [file])[0];
      const path = here ?? matchGuidePaths(comment.file, files, (file) => [file])[0];
      const range =
        comment.line === undefined
          ? ""
          : `:${comment.line}${comment.endLine !== undefined && comment.endLine > comment.line ? `-${comment.endLine}` : ""}${comment.side === "old" ? " (old)" : ""}`;
      const anchor: CommentAnchor | undefined =
        here !== undefined && comment.line !== undefined
          ? {
              path: here,
              line: comment.line,
              ...(comment.endLine !== undefined && comment.endLine > comment.line
                ? { endLine: comment.endLine }
                : {}),
              ...(comment.side === "old" ? { side: "old" as const } : {}),
            }
          : undefined;
      const quote = anchor && source.quote?.(anchor);
      const about = anchor ? "" : `\`${path ?? comment.file}${range}\`: `;
      threads.push(
        ...writeThread({
          id,
          resolved: false,
          ...(anchor ? { anchor } : {}),
          ...(quote === undefined ? {} : { quote }),
          messages: [
            {
              author: source.author ?? "Agent",
              at: source.at ?? "",
              body: `${KIND[comment.kind]}${about}${comment.body.trim()}`,
            },
          ],
        }),
        "",
      );
    }
    // The threads that the review has on these files, at the first block that names each.
    for (const thread of carried.splice(0)) {
      if (thread.anchor && paths.includes(thread.anchor.path)) {
        marks.push(`[^${thread.id}]`);
        threads.push(...writeThread(thread), "");
      } else carried.push(thread);
    }
    if (marks.length > 0) out.push(marks.join(" "), "");
  };

  for (const segment of source.guide?.segments ?? []) {
    const paths = [
      ...new Set(
        segment.files.flatMap((pattern) => matchGuidePaths(pattern, files, (file) => [file])),
      ),
    ];
    out.push(`## ${segment.title.replace(/\s+/g, " ").trim()}`, "");
    const summary = segment.summary?.trim() ?? "";
    if (segment.critical || summary)
      out.push(`${segment.critical ? "**Read with care.** " : ""}${summary}`.trim(), "");
    // A comment of a segment that names no changed file is on the segment's words.
    if (paths.length > 0 || segment.comments?.length) diff(paths, segment.comments);
    for (const path of paths) shown.add(path);
  }
  // Every changed file is in the review: those that no segment names are at the end.
  const rest = files.filter((path) => !shown.has(path));
  if (rest.length > 0) {
    if (source.guide?.segments.length) out.push("## Other files", "");
    diff(rest);
  }
  // What is left has no place in the text: a thread and no mark.
  for (const thread of carried) threads.push(...writeThread(thread), "");
  return [...out, ...threads].join("\n").replace(/\n+$/, "\n");
}

/** True for a line of a `diff` block that is a line of a patch, and not a path. */
export const isPatchLine = (line: string) => PATCH_LINE.test(line);
/** The path that a line of a `diff` block names (`pathLine`, the other way). */
export const pathOfLine = (line: string) => line.replace(/^\.\//, "");
