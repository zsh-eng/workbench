import { LoadingText } from "@/v2/primitives/LoadingText";
import { replyKey } from "@/v2/behaviors/document-drafts";
import type { FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useRef, useMemo, useState } from "react";
import {
  anchorOfRange,
  lastLine,
  rangeOf,
  underLines,
  underText,
  type UnderLine,
} from "@/v2/behaviors/diff-comments";
import { changedLines, quoteOf, showsLine, visibleDiffLines } from "@/v2/behaviors/diff-lines";
import {
  anchorText,
  type CommentAnchor,
  type CommentThread,
} from "@/v2/behaviors/markdown-comments";
import { threadsOfDiff } from "@/v2/behaviors/review-file";
import { useLatest } from "@/v2/effects/use-latest";
import { useNearView } from "@/v2/effects/use-near-view";
import { diffHeight, DiffLines } from "@/v2/primitives/code/DiffLines";
import {
  CommentDraft,
  CommentThreadView,
  type CommentThreadProps,
} from "@/v2/primitives/markdown/CommentThread";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, font, tokens } from "@/v2/theme/tokens.stylex";

/** A diff with more lines than this starts closed: the reader opens it. */
const LONG = 600;
/** The page's scroller: a diff is drawn when it comes near its view. */
const SCROLLER = '[data-slot="document-scroller"]';

/** The thread views' wiring, the same for every thread of the page. */
export interface DiffThreads {
  drafts?: CommentThreadProps["drafts"];
  /** The open thread. */
  active: string | undefined;
  /** The thread that closed last: its line takes the focus back. */
  closed: string | undefined;
  /** The thread that find opened for a match: it does not take the focus. */
  found?: string;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onFocusLeft: () => void;
  /** The reader starts a comment: the open thread closes. */
  onStart: () => void;
  onReply?: CommentThreadProps["onReply"];
  onResolve?: CommentThreadProps["onResolve"];
  /** A new comment on lines of a file. Without it the diff is read only. */
  onComment?: (anchor: CommentAnchor, quote: string | undefined, body: string) => void;
  /** Pierre drew a file's lines: find in the page paints its matches then. */
  onDrawn?: () => void;
}

function DiffFile({
  path,
  file,
  loading,
  draftOnly,
  found,
  threads,
  wiring,
}: {
  path: string;
  /** Undefined: the review's change has no such file, or its diffs are not read yet. */
  file: FileDiffMetadata | undefined;
  loading: boolean;
  draftOnly?: boolean;
  /**
   * The reader went to a match of find in this file: a number that is new
   * for each such move. The file opens then, and its lines are drawn.
   */
  found: number | undefined;
  /** The threads on lines of this file. */
  threads: readonly CommentThread[];
  wiring: DiffThreads;
}) {
  // What the reader chose. Before that, a long diff is closed. The diff of
  // the open thread shows, so the thread is on the page.
  const saved = wiring.drafts?.line(path);
  const [chosen, setChosen] = useState<boolean | undefined>(() => saved && true);
  const holdsActive = threads.some((thread) => thread.id === wiring.active);
  const open = file !== undefined && (holdsActive || (chosen ?? visibleDiffLines(file) <= LONG));
  // A move to a match opens the file, once for a move: the reader can close
  // it after that, and it stays closed until the next move.
  const [went, setWent] = useState<number>();
  if (found !== undefined && found !== went) {
    setWent(found);
    setChosen(true);
  }
  const [draft, setDraft] = useState<CommentAnchor | undefined>(() => saved?.anchor);
  const [place, near] = useNearView<HTMLDivElement>(SCROLLER);
  const drawn = near || holdsActive || found !== undefined;
  const container = useRef<HTMLDivElement>(null);
  const { onComment } = wiring;
  const latest = useLatest(wiring);

  // One function for the life of the file: Pierre draws again for a new one.
  const startComment = useCallback(
    (range: SelectedLineRange) => {
      // A different line cannot silently take an unfinished comment.
      if (latest.current.drafts?.line(path)) {
        container.current
          ?.querySelector<HTMLInputElement>('[data-slot="comment-draft"] input')
          ?.focus();
        return;
      }
      latest.current.onStart();
      setDraft(anchorOfRange(path, range));
    },
    [path, latest],
  );

  // A thread whose line the diff does not show is under the file's lines.
  const placed = threads.filter(
    (thread) =>
      file &&
      thread.anchor &&
      showsLine(file, thread.anchor.side ?? "new", lastLine(thread.anchor)),
  );
  const inDiff =
    draft && file && showsLine(file, draft.side ?? "new", lastLine(draft)) ? draft : undefined;
  const loose = threads.filter((thread) => !placed.includes(thread));
  // The same text gives the same objects, so Pierre does not draw the lines again.
  const under = underText(
    placed.map((thread) => [thread.id, thread.anchor!] as const),
    inDiff,
  );
  const [kept, setKept] = useState(() => ({ under, lines: underLines(under) }));
  const current = kept.under === under ? kept : { under, lines: underLines(under) };
  if (current !== kept) setKept(current);
  const annotations = current.lines;
  const picked = useMemo<SelectedLineRange | null>(
    () => (inDiff ? rangeOf(inDiff) : null),
    [inDiff],
  );

  const view = (thread: CommentThread) => (
    <CommentThreadView
      key={replyKey(thread)}
      thread={thread}
      drafts={wiring.drafts}
      active={wiring.active === thread.id}
      takesFocus={wiring.closed === thread.id}
      found={wiring.found === thread.id}
      onOpen={wiring.onOpen}
      onClose={() => wiring.onClose(thread.id)}
      onFocusLeft={wiring.onFocusLeft}
      onReply={wiring.onReply}
      onResolve={wiring.onResolve}
    />
  );
  const counts = file && changedLines(file);
  const quote = file && draft && quoteOf(file, draft.side ?? "new", draft.line, lastLine(draft));
  // A new review can lose an entire hunk. Keep the comment and original
  // quote available below the diff without attaching them to new code.
  const changed = !inDiff || !onComment || (saved !== undefined && saved.quote !== quote);
  const editor = draft && (
    <CommentDraft
      code
      initialText={saved?.body}
      onDraft={(text) => wiring.drafts?.editLine(draft, text, changed ? saved?.quote : quote)}
      locked={changed}
      refused={changed ? "The code changed. Copy your draft before dismissing it." : undefined}
      label={`Comment on ${anchorText(draft)}`}
      words={saved?.quote ?? quote ?? `${path}:${draft.line}`}
      onSend={(body) => {
        wiring.drafts?.editLine(draft, "");
        onComment?.(draft, quote, body);
        setDraft(undefined);
      }}
      onCancel={() => {
        wiring.drafts?.editLine(draft, "");
        setDraft(undefined);
      }}
    />
  );
  if (draftOnly && !draft) return null;
  return (
    <div ref={container} data-slot="diff-file" data-diff-file={path} {...stylex.props(styles.file)}>
      <button
        type="button"
        aria-expanded={file ? open : undefined}
        disabled={!file}
        onClick={() => {
          setChosen(!open);
          // The open thread closes with its diff.
          if (holdsActive && wiring.active !== undefined) wiring.onClose(wiring.active);
        }}
        {...stylex.props(styles.header, open && styles.headerOpen)}
      >
        {file && (
          <V2Icon name="chevron" size={12} xstyle={[styles.fold, !open && styles.foldShut]} />
        )}
        <span {...stylex.props(text.mono, text.truncate, styles.path)}>{path}</span>
        {!open && placed.length > 0 && (
          <span {...stylex.props(styles.none)}>
            {placed.length} {placed.length === 1 ? "comment" : "comments"}
          </span>
        )}
        {counts ? (
          <span {...stylex.props(text.mono, styles.counts)}>
            <span {...stylex.props(styles.added)}>+{counts.added}</span>
            <span {...stylex.props(styles.removed)}>−{counts.removed}</span>
          </span>
        ) : (
          <span {...stylex.props(styles.none)}>
            {loading ? <LoadingText>Loading…</LoadingText> : "Not in this change"}
          </span>
        )}
      </button>
      {open && (
        // The lines keep their place before they are drawn, so the page does not jump.
        <div ref={place} {...stylex.props(!drawn && styles.reserve(diffHeight(file)))}>
          {drawn && (
            <DiffLines<UnderLine>
              file={file}
              annotations={annotations}
              selected={picked}
              onLines={onComment && startComment}
              onDrawn={wiring.onDrawn}
              renderAnnotation={({ metadata }) => (
                <div data-slot="diff-thread" {...stylex.props(styles.band)}>
                  {metadata.threads.map((id) => {
                    const thread = placed.find((given) => given.id === id);
                    return thread && view(thread);
                  })}
                  {metadata.draft && editor}
                </div>
              )}
            />
          )}
        </div>
      )}
      {(loose.length > 0 || (draft && !inDiff && !loading)) && (
        <div data-slot="diff-thread" {...stylex.props(styles.band, styles.bandLoose)}>
          {!inDiff && !loading && editor}
          {loose.map(view)}
        </div>
      )}
    </div>
  );
}

/**
 * A `diff` block of a review file: the diffs of the files that it names, each
 * under its path, with the comment threads on its lines under their line.
 * Pierre draws the lines (`DiffLines`). A file's diff is drawn when the
 * reader comes near it, and a long one when the reader opens it.
 */
export function DiffBlock({
  paths,
  diffs,
  loading = false,
  draftOnly,
  found,
  threads,
  wiring,
}: {
  paths: readonly string[];
  /** The diff of each changed file of the review, by its path. */
  diffs: ReadonlyMap<string, FileDiffMetadata>;
  /** The diffs are not read yet. */
  loading?: boolean;
  /** Paths that have disappeared from the review. */
  draftOnly?: boolean;
  /** The file that has the match of find that the reader went to, and the number of that move. */
  found?: { path: string; go: number };
  /** The block's threads that are on a line of one of its files. */
  threads: readonly CommentThread[];
  wiring: DiffThreads;
}) {
  // Avoid presenting a stack of closed files that immediately expands
  // under the pointer. Keep existing comments and any prior patch visible.
  if (loading && !diffs.size && !threads.length && !draftOnly) {
    return (
      <div data-slot="diff-block" {...stylex.props(styles.pending)}>
        <span role="status">
          <LoadingText>Reading changes…</LoadingText>
        </span>
      </div>
    );
  }
  const { lines } = threadsOfDiff(threads, paths);
  return (
    <div data-slot="diff-block" {...stylex.props(styles.block)}>
      {paths.map((path) => (
        <DiffFile
          key={path}
          path={path}
          file={draftOnly ? undefined : diffs.get(path)}
          draftOnly={draftOnly}
          loading={loading}
          found={found?.path === path ? found.go : undefined}
          threads={lines.get(path) ?? NONE}
          wiring={wiring}
        />
      ))}
    </div>
  );
}

const NONE: readonly CommentThread[] = [];
// The page is narrow when the margin has no room beside the text: the same
// measure as `DocumentView`, whose scroller is the container.
const narrow = "@container (max-width: 915px)";

const styles = stylex.create({
  pending: {
    minHeight: 42,
    display: "flex",
    alignItems: "center",
    fontSize: 13,
    color: tokens.muted,
  },
  block: { display: "flex", flexDirection: "column", gap: 8, minWidth: 0 },
  file: {
    minWidth: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    borderRadius: 10,
    overflow: "hidden",
    // The diff's own type: the page's is larger.
    fontSize: 13,
    lineHeight: "20px",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: 9,
    width: "100%",
    height: 40,
    paddingBlock: 0,
    paddingInline: 14,
    borderWidth: 0,
    backgroundColor: tokens.panel,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12,
    textAlign: "left",
    cursor: { default: "pointer", ":disabled": "default" },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: -2,
  },
  headerOpen: {
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  fold: {
    flexShrink: 0,
    color: tokens.faint,
    transitionProperty: "transform",
    transitionDuration: "140ms",
    transitionTimingFunction: ease.out,
  },
  // The icon points down: a closed file's points to its path.
  foldShut: { transform: "rotate(-90deg)" },
  path: { flex: "1", minWidth: 0 },
  counts: { display: "inline-flex", gap: 6, flexShrink: 0 },
  added: { color: tokens.green },
  removed: { color: tokens.red },
  none: { flexShrink: 0, color: tokens.faint },
  reserve: (height: number) => ({ minHeight: height }),
  // What is under a line. Pierre puts it at the left edge of the code's
  // column, and the code's first character is 7px in. A thread's words are
  // 16px in its own box, so the box starts 9px before the column: its words
  // start where the code does. On a narrow page a thread's box has no
  // padding, and starts where the code does.
  band: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    maxWidth: 668,
    marginLeft: { default: -9, [narrow]: 7 },
    paddingBlock: 8,
    paddingRight: 16,
    fontFamily: font.ui,
    whiteSpace: "normal",
  },
  // Under the file's lines there is no column: the words start where the file's path does.
  bandLoose: {
    marginLeft: 0,
    paddingLeft: { default: 19, [narrow]: 35 },
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
});
