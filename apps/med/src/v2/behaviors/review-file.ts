import { matchGuidePaths } from "@/shared/guide-paths";
import type { SavedGuide } from "@/shared/review-guide";
import { languageOf, textOf, type MarkdownBlock } from "@/v2/behaviors/markdown";
import {
  writeThread,
  type CommentAnchor,
  type CommentThread,
} from "@/v2/behaviors/markdown-comments";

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
 * here is pure.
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
  let ids = 0;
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
  return [...out, ...threads].join("\n").replace(/\n+$/, "\n");
}

/**
 * The files that a `diff` code block names, one path a line. A block that
 * holds a patch (`+`, `-`, `@@`) is code, and names none. `./` starts a path
 * that would read as a line of a patch, and is not a part of it.
 */
export function diffPaths(block: Pick<MarkdownBlock, "node">): string[] | undefined {
  if (block.node.tagName !== "pre") return undefined;
  const code = block.node.children.find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (code?.type !== "element" || languageOf(code) !== "diff") return undefined;
  const lines = textOf(code)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);
  if (lines.length === 0 || lines.some((line) => PATCH_LINE.test(line))) return undefined;
  return [...new Set(lines.map((line) => line.replace(/^\.\//, "")))];
}

/** A name with its commit, as a field has it: `main @ 9f3e85d`. */
const named = (field: string | undefined) => field?.split(" @ ", 1)[0]!.trim() || undefined;

/** What a review file says about itself, in one line: `workbench · thread-store → main`. */
export function reviewLine(meta: Readonly<Record<string, string>> | undefined): string | undefined {
  if (!meta) return undefined;
  const base = named(meta.base);
  const head = named(meta.head);
  const range = head && base ? `${head} → ${base}` : (head ?? base);
  const line = [meta.repo?.trim(), range].filter(Boolean).join(" · ");
  return line || undefined;
}

/**
 * The threads of a `diff` block: those on a line of one of its files, by
 * file, and the others, which are about the block.
 */
export function threadsOfDiff(threads: readonly CommentThread[], paths: readonly string[]) {
  const lines = new Map<string, CommentThread[]>();
  const block: CommentThread[] = [];
  for (const thread of threads) {
    const path = thread.anchor?.path;
    if (path === undefined || !paths.includes(path)) block.push(thread);
    else lines.set(path, [...(lines.get(path) ?? []), thread]);
  }
  return { lines, block };
}
