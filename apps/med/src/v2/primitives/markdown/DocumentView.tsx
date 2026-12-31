import { replyKey, type DocumentDrafts } from "@/v2/behaviors/document-drafts";
import { primaryKey } from "@/v2/theme/keys";
import { composing } from "@/v2/effects/keyboard";
import type { FileDiffMetadata } from "@pierre/diffs";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  blockCommentEdit,
  replyEdit,
  resolveEdit,
  sameLines,
  wordsCommentEdit,
  type DocumentEdit,
} from "@/v2/behaviors/document-edit";
import {
  aimAt,
  contentsMatches,
  findPattern,
  findPlaces,
  firstMatchFrom,
  indexOfAim,
  matchAt,
  stepMatch,
  type FindAim,
  type FindOptions,
} from "@/v2/behaviors/document-find";
import { commentTime, currentHeading, pageOf } from "@/v2/behaviors/document-page";
import { parseMarkdown, type MarkdownKind } from "@/v2/behaviors/markdown";
import { addBlockComment, type CommentAnchor } from "@/v2/behaviors/markdown-comments";
import { reviewLine, threadsOfDiff } from "@/v2/behaviors/review-file";
import {
  commentOnSelection,
  earlierPlaces,
  type SelectedWords,
} from "@/v2/behaviors/selection-comment";
import { NO_PROSE, useDocumentFind, type ProseMatches } from "@/v2/effects/use-document-find";
import { useWindowEvent } from "@/v2/effects/use-event";
import { CodeWorkers } from "@/v2/primitives/code/CodeWorkers";
import { Block, openLink } from "@/v2/primitives/markdown/Block";
import { readPageSelection } from "@/v2/primitives/markdown/selection";
import {
  CommentDraft,
  CommentStart,
  CommentThreadView,
} from "@/v2/primitives/markdown/CommentThread";
import { DiffBlock, type DiffThreads } from "@/v2/primitives/markdown/DiffBlock";
import { DocumentContents } from "@/v2/primitives/markdown/DocumentContents";
import { DocumentFind } from "@/v2/primitives/markdown/DocumentFind";
import { tokens } from "@/v2/theme/tokens.stylex";

/** What a page draws for find: the pattern, the file's text, and the open thread. */
interface Drawn {
  pattern: RegExp | null;
  markdown: string;
  active: string | undefined;
}
/** Find is closed: the page draws nothing for it. */
const NOT_DRAWN: Drawn = { pattern: null, markdown: "", active: undefined };

const SPACE = {
  first: "spaceFirst",
  section: "spaceSection",
  subsection: "spaceSubsection",
  afterTitle: "spaceAfterTitle",
  afterHeading: "spaceAfterHeading",
  block: "spaceBlock",
} as const;

/**
 * A Markdown file as a page to read: its contents beside it, and its comment
 * threads beside the words they are about. The comments are in the file
 * (`behaviors/markdown-comments.ts`), so a reply or a change of a thread's
 * state is a new text of the file, given to `onChange`.
 *
 * A thread is level with its block, or under the thread before it when that
 * one is long: the text and the threads are two columns of floats, so the
 * text keeps its rhythm and nothing is measured. In a narrow place the
 * contents go, and the threads are under their block: a closed one is one line.
 *
 * A review file (`behaviors/review-file.ts`) is such a page with `diffs`: a
 * `diff` block that names files shows their diffs, as wide as the text and
 * the margin, and starts under the threads above it. A thread on a line of a
 * diff is under its line. Give `diffs` from the first time the page shows
 * (an empty map while the diffs load): Pierre's workers start with it.
 *
 * Find (⌘F) is of the whole page: its prose, the lines of its diffs, also
 * those that are not drawn yet, and its threads' words. The page takes ⌘F
 * when the reader is in it; `takesFind` gives it the key always, for a page
 * that is alone in the window.
 *
 * The page keeps which thread is open and a reply that is not sent yet. Give
 * another file another `key`.
 */
export function DocumentView({
  markdown,
  kind = "document",
  author = "You",
  onChange,
  diffs,
  diffsLoading = false,
  takesFind = false,
  focusOnOpen = false,
  drafts,
  vaultDocument,
  onWikiLink,
  onFileLink,
}: {
  markdown: string;
  kind?: MarkdownKind;
  /** The reader's name on a reply. */
  author?: string;
  /**
   * The file with a new comment, a reply or a new state of a thread; the
   * edit that made it; and the text that it was made on, which is this
   * page's `markdown`. The file's keeper makes the edit again when the file
   * has another text by then (`behaviors/document-edit.ts`). Without it the
   * threads are read only.
   */
  onChange?: (markdown: string, again: DocumentEdit, base: string, body?: string) => void;
  /** The diff of each changed file of a review, by its path. */
  diffs?: ReadonlyMap<string, FileDiffMetadata>;
  /** The diffs are not read yet: a file with none is not out of the change. */
  diffsLoading?: boolean;
  /** ⌘F opens this page's find also when the reader is not in the page. */
  takesFind?: boolean;
  /** Let the keyboard scroll a directly opened document without a click. */
  focusOnOpen?: boolean;
  drafts?: DocumentDrafts;
  vaultDocument?: string;
  onWikiLink?: (target: string) => void;
  onFileLink?: (href: string) => void;
}) {
  const idPrefix = useId();
  const wikiLinks = Boolean(onWikiLink);
  const page = useMemo(
    () =>
      pageOf(parseMarkdown(markdown, { kind, wikiLinks, comments: true, fields: true }), {
        review: Boolean(diffs),
      }),
    [markdown, kind, wikiLinks, diffs],
  );
  const [opened, setOpened] = useState<string | undefined>(() => drafts?.active(page.threads));
  // The thread that closed last: its line takes the focus back.
  const [closed, setClosed] = useState<string>();
  const [current, setCurrent] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const attachScroller = useCallback(
    (node: HTMLDivElement | null) => {
      scroller.current = node;
      if (node && focusOnOpen && document.activeElement === document.body)
        node.focus({ preventScroll: true });
    },
    [focusOnOpen],
  );
  // The words that the reader selected in one block, and then the comment
  // that the reader writes on them. Neither is in the file yet.
  const [picked, setSelected] = useState<SelectedWords & { of: string; refused?: string }>();
  // The words were selected in a text of the file: in a new text they are not selected.
  const selected = picked?.of === markdown ? picked : undefined;
  const [drafted, setDraft] = useState<
    { words: SelectedWords; source: string; refused?: string } | undefined
  >(() => drafts?.comment());
  // A writer can move or replace a paragraph while the reader is away.
  // Follow an unambiguous move, never attach by an old line number alone.
  const draft = useMemo(() => {
    if (!drafted) return;
    const { source, words } = drafted;
    const place = source === markdown ? words : sameLines(source, words.start, words.end, markdown);
    if (!place || !page.rows.some((row) => row.block.start === place.start)) return;
    return { ...drafted, words: { ...words, ...place }, source: markdown };
  }, [drafted, markdown, page]);
  // The section that the reader chose in the contents, and where the page then was.
  const chosen = useRef<{ id: string; top: number }>(undefined);
  // A thread that is gone from the file is not open: a new thread with its id starts closed.
  const active = page.threads.some((given) => given.id === opened) ? opened : undefined;
  if (opened !== undefined && active === undefined) setOpened(undefined);
  // The thread that find opened for a match: the focus stays in the find bar.
  const [foundThread, setFoundThread] = useState<string>();
  const open = (id: string | undefined) => {
    setOpened(id);
    setClosed(undefined);
    setFoundThread(undefined);
  };
  const close = (id: string) => {
    setOpened(undefined);
    setClosed(id);
  };
  const headings = page.title
    ? [page.title, ...page.outline.map((item) => item.heading)]
    : page.outline.map((item) => item.heading);

  // Find in the page. Closed, it keeps its query for the next time.
  const root = useRef<HTMLDivElement>(null);
  // The reader's last press was in this page: ⌘F is this page's.
  const inside = useRef(false);
  const [find, setFind] = useState<{
    open: boolean;
    query: string;
    options: FindOptions;
    /** The match that the reader stepped to. Before a step: the first one from the row `from`. */
    hit?: number;
    from: number;
    /** Counts the reader's moves: the page goes to the match for each. */
    go: number;
    /** Counts the times that the bar took the focus. */
    asked: number;
  }>({ open: false, query: "", options: {}, from: 0, go: 0, asked: 0 });
  const read = useMemo(
    () => (find.open ? findPattern(find.query, find.options) : null),
    [find.open, find.query, find.options],
  );
  const pattern = read instanceof RegExp ? read : null;
  // One object while the pattern and what the page draws are the same.
  const [drew, setDrew] = useState<Drawn>(NOT_DRAWN);
  const drawn = !pattern
    ? NOT_DRAWN
    : drew.pattern === pattern && drew.markdown === markdown && drew.active === active
      ? drew
      : { pattern, markdown, active };
  if (drawn !== drew) setDrew(drawn);
  // The matches in the prose, counted where it is drawn (`useDocumentFind`).
  const [prose, setProse] = useState<ProseMatches>(NO_PROSE);
  const counted = prose.of === drawn;
  const places = useMemo(
    () => (pattern ? findPlaces(page, diffs, counted ? prose.rows : [], pattern) : []),
    [pattern, page, diffs, counted, prose],
  );
  const total = places.reduce((sum, place) => sum + place.count, 0);
  // The match that the reader's last move went to. In a new text of the page
  // the reader stays on it; if it is gone, on the match with its number.
  const [moved, setMoved] = useState<{ go: number; first: string; aim: string; index: number }>();
  const kept = moved?.go === find.go ? moved : undefined;
  const wanted = kept
    ? ((kept.aim ? indexOfAim(places, JSON.parse(kept.aim) as FindAim) : undefined) ?? kept.index)
    : (find.hit ?? firstMatchFrom(places, find.from));
  const at = Math.max(0, Math.min(wanted, total - 1));
  // Before the prose is counted, a number is of another match: the reader is on none.
  const on = counted ? aimAt(places, at) : undefined;
  // The same object while the reader is on the same match.
  const aim = on ? JSON.stringify(on) : "";
  // A move that found nothing is kept too (`first` is empty), when all the
  // page's text is read: a match that a later text has is not one that the
  // reader went to.
  if (pattern && counted && (aim || !diffsLoading) && (kept?.aim !== aim || kept.index !== at))
    setMoved({ go: find.go, first: kept ? kept.first : aim, aim, index: at });
  const target = useMemo(() => (aim ? (JSON.parse(aim) as FindAim) : undefined), [aim]);
  // The match that the reader's move went to, while the reader is on it: its
  // file opens. It is the same object in the render that counts a new text
  // again, and it is none when a new text put another match in its place.
  const first = kept?.first && kept.aim === kept.first ? kept.first : "";
  const went = useMemo(() => (first ? (JSON.parse(first) as FindAim) : undefined), [first]);
  const painted = useDocumentFind(scroller, pattern, drawn, target, find.go, setProse);
  const matches = useMemo(
    () => (pattern ? contentsMatches(page, places) : undefined),
    [pattern, page, places],
  );
  // The first row that is in view: find starts from it.
  const rowInView = () => {
    const view = scroller.current;
    if (!view) return 0;
    const top = view.getBoundingClientRect().top;
    const rows = view.querySelectorAll("[data-md-row]");
    for (let row = 0; row < rows.length; row++)
      // A row's box has no height: its parts are floats.
      if ((rows[row]!.firstElementChild?.getBoundingClientRect().bottom ?? 0) > top + 1) return row;
    return 0;
  };
  const step = (by: 1 | -1) => {
    if (total === 0) return;
    // The reader is on a match in a closed thread: the next step opens the
    // thread, so the reader sees the match, and stays on it.
    const closedOn = by === 1 && target?.kind === "thread" && target.id !== active;
    const next = closedOn ? at : stepMatch(at, total, by);
    const place = matchAt(places, next)?.place;
    // A match in a thread's words: the thread opens, so all its words show.
    if (place?.kind === "thread") {
      open(place.id);
      setFoundThread(place.id);
    }
    setFind((given) => ({ ...given, hit: next, go: given.go + 1 }));
  };
  // A new query or a new way to read it: the first match from where the reader is.
  const ask = (change: { query?: string; options?: FindOptions }) =>
    setFind((given) => ({
      ...given,
      ...change,
      hit: undefined,
      from: given.hit === undefined ? given.from : rowInView(),
      go: given.go + 1,
    }));
  useWindowEvent(
    "pointerdown",
    (event) => {
      inside.current =
        event.target instanceof Node && Boolean(root.current?.contains(event.target));
    },
    { capture: true },
  );
  // The keys of find are this page's: the reader is in it, and no dialog is over it.
  const ownsFind = () => {
    const view = root.current;
    if (!view?.checkVisibility()) return false;
    if (document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return false;
    const focus = document.activeElement;
    if (view.contains(focus)) return true;
    // The reader's last press was on the page's words, which take no focus.
    return takesFind || (inside.current && (!focus || focus === document.body));
  };
  useWindowEvent(
    "keydown",
    (event) => {
      if (!primaryKey(event) || event.altKey || event.defaultPrevented || composing(event)) return;
      const key = event.key.toLowerCase();
      if (key === "f" && !event.shiftKey) {
        if (!ownsFind()) return;
        event.preventDefault();
        event.stopPropagation();
        // Words of one line that the reader selected are the query.
        const words = window.getSelection()?.toString() ?? "";
        const query =
          words.trim() && !words.includes("\n") && words.length < 200 ? words : undefined;
        setFind((given) => ({
          ...given,
          open: true,
          ...(query === undefined ? {} : { query }),
          hit: undefined,
          from: rowInView(),
          go: given.go + 1,
          asked: given.asked + 1,
        }));
      } else if (key === "g" && find.open && ownsFind()) {
        event.preventDefault();
        event.stopPropagation();
        step(event.shiftKey ? -1 : 1);
      }
    },
    { capture: true },
  );

  // Reads the reader's selection: words of one block can take a comment.
  const readSelection = () => {
    if (!onChange) return;
    const read = readPageSelection();
    if (!read) {
      if (picked) setSelected(undefined);
      return;
    }
    const chosen = {
      start: read.start,
      end: read.end,
      words: read.words,
      earlier: earlierPlaces(read.before, read.words),
    };
    // Tries the comment now: the reader knows before they write that the file cannot hold it.
    const trial: { ok: true } | { ok: false; reason: string } = read.more
      ? { ok: false, reason: "A comment's words are in one paragraph." }
      : commentOnSelection(markdown, chosen, { author, at: "", body: "?" }, { kind, wikiLinks });
    setSelected({ ...chosen, of: markdown, ...(trial.ok ? {} : { refused: trial.reason }) });
  };
  const comment = (body: string) => {
    if (!draft) return;
    const { words } = draft;
    const message = { author, at: commentTime(new Date()), body };
    const edit = commentOnSelection(markdown, words, message, { kind, wikiLinks });
    if (!edit.ok) {
      setDraft({ ...draft, refused: edit.reason });
      return;
    }
    onChange?.(
      edit.markdown,
      wordsCommentEdit(markdown, words, message, { kind, wikiLinks }),
      markdown,
      body,
    );
    drafts?.editComment();
    setDraft(undefined);
    // The new thread shows closed, beside its words, with the focus on its line.
    close(edit.id);
  };
  const click = (event: MouseEvent<HTMLDivElement>) => {
    // The margin's controls do their own work.
    if (event.target instanceof Element && event.target.closest(MARGIN_SLOT)) return;
    readSelection();
    if (openLink(event, { wiki: onWikiLink, file: onFileLink })) return;
    if (!(event.target instanceof Element)) return;
    // A link or a control in marked words does its own work.
    if (event.target.closest("a, button, input, summary")) return;
    // A click on marked words opens their thread; a second click closes it.
    const comment = event.target.closest<HTMLElement>("mark[data-comment]")?.dataset.comment;
    if (comment === undefined || !window.getSelection()?.isCollapsed) return;
    open(active === comment ? undefined : comment);
  };
  const follow = () => {
    const view = scroller.current;
    if (!view || headings.length === 0) return;
    // The section that the reader chose stays the current one until the page moves again.
    if (chosen.current && Math.abs(view.scrollTop - chosen.current.top) < 1) {
      setCurrent(chosen.current.id);
      return;
    }
    chosen.current = undefined;
    const top = view.getBoundingClientRect().top;
    const at = currentHeading(
      headings.map((heading) => {
        const element = document.getElementById(idPrefix + heading.id);
        return element ? element.getBoundingClientRect().top - top : undefined;
      }),
      view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 1,
    );
    setCurrent(headings[at]!.id);
  };
  // Moves the page, and only the page, so that the element is `under` its top.
  const bring = (element: Element | null | undefined, under: number) => {
    const view = scroller.current;
    if (!view || !element) return;
    view.scrollTop +=
      element.getBoundingClientRect().top - view.getBoundingClientRect().top - under;
  };
  const reply = (id: string, body: string) => {
    const thread = page.threads.find((given) => given.id === id);
    if (!thread) return;
    const again = replyEdit(thread, { author, at: commentTime(new Date()), body });
    const next = again(markdown);
    if (next !== undefined) onChange?.(next, again, markdown, body);
  };
  const resolve = (id: string, resolved: boolean) => {
    const thread = page.threads.find((given) => given.id === id);
    if (!thread) return;
    const again = resolveEdit(thread, resolved);
    const next = again(markdown);
    if (next === undefined) return;
    onChange?.(next, again, markdown);
    // A resolved thread is done: it closes to its one line.
    if (resolved) close(id);
  };
  // A comment on lines of a diff is a comment on its block, of the lines `start` to `end`.
  const commentLines = (
    block: { start: number; end: number },
    anchor: CommentAnchor,
    quote: string | undefined,
    body: string,
  ) => {
    const message = { author, at: commentTime(new Date()), body };
    const code = { anchor, ...(quote === undefined ? {} : { quote }) };
    const edit = addBlockComment(markdown, block.end, message, code);
    if (!edit.ok) return;
    onChange?.(edit.markdown, blockCommentEdit(markdown, block, message, code), markdown, body);
    close(edit.id);
  };
  const wiring: Omit<DiffThreads, "onComment"> = {
    onDrawn: painted,
    found: foundThread,
    active,
    closed,
    drafts,
    onOpen: open,
    onClose: close,
    onFocusLeft: () => setClosed(undefined),
    onStart: () => open(undefined),
    onReply: onChange && reply,
    onResolve: onChange && resolve,
  };
  const about = reviewLine(page.meta);
  const files = new Set(page.rows.flatMap((row) => row.diff ?? [])).size;
  const thread = (given: (typeof page.threads)[number]) => (
    <CommentThreadView
      key={replyKey(given)}
      drafts={drafts}
      thread={given}
      active={active === given.id}
      takesFocus={closed === given.id}
      found={foundThread === given.id}
      onOpen={open}
      onClose={() => close(given.id)}
      onFocusLeft={() => setClosed(undefined)}
      onReply={onChange && reply}
      onResolve={onChange && resolve}
    />
  );

  const absent =
    diffs &&
    drafts?.linePaths().filter((path) => !page.rows.some((row) => row.diff?.includes(path)));
  const commentEditor = drafted && (
    <CommentDraft
      words={drafted.words.words}
      initialText={drafts?.comment()?.body}
      locked={!draft}
      refused={draft ? draft.refused : "The passage changed. Copy your draft before dismissing it."}
      onDraft={(body) => {
        const { words, source } = draft ?? drafted;
        drafts?.editComment({ words, source, body });
      }}
      onSend={comment}
      onCancel={() => {
        drafts?.editComment();
        setDraft(undefined);
        setSelected(undefined);
      }}
    />
  );

  const view = (
    // A selection that the pointer ends beside the text is read here.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={root}
      data-slot="document-view"
      onMouseUp={readSelection}
      {...stylex.props(styles.root)}
    >
      {find.open && (
        <DocumentFind
          key={find.asked}
          query={find.query}
          options={find.options}
          at={at}
          total={pattern && !counted ? undefined : total}
          error={read && !(read instanceof RegExp) ? read.error : undefined}
          onQuery={(query) => ask({ query })}
          onOptions={(options) => ask({ options })}
          onStep={step}
          onClose={() => setFind((given) => ({ ...given, open: false }))}
        />
      )}
      <div {...stylex.props(styles.contents, files > 0 && styles.reviewContents)}>
        <DocumentContents
          page={page}
          matches={matches}
          current={current ?? headings[0]?.id}
          active={active}
          onHeading={(id) => {
            bring(document.getElementById(idPrefix + id), 32);
            // A short last section cannot come up to the top: it is the current one all the same.
            chosen.current = { id, top: scroller.current?.scrollTop ?? 0 };
            setCurrent(id);
          }}
          onFile={(path, row) =>
            bring(
              scroller.current
                ?.querySelectorAll("[data-md-row]")
                [row]?.querySelector(`[data-diff-file="${CSS.escape(path)}"]`),
              32,
            )
          }
          onThread={(id) => {
            open(id);
            const view = scroller.current;
            const third = (view?.clientHeight ?? 0) / 3;
            const place =
              view?.querySelector(`mark[data-comment="${CSS.escape(id)}"]`) ??
              view?.querySelector(`[data-comment-thread="${CSS.escape(id)}"]`);
            if (place) {
              bring(place, third);
              return;
            }
            // A thread on a line of a diff that is not drawn yet: its file
            // comes up, the open thread makes the diff show, and the thread
            // takes the focus, which brings it into view.
            const row = page.rows.findIndex((given) =>
              given.threads.some((thread) => thread.id === id),
            );
            const path = page.rows[row]?.threads.find((thread) => thread.id === id)?.anchor?.path;
            if (path !== undefined)
              bring(
                view
                  ?.querySelectorAll("[data-md-row]")
                  [row]?.querySelector(`[data-diff-file="${CSS.escape(path)}"]`),
                third,
              );
          }}
        />
      </div>
      {/* The links and the marked words inside are the controls; the page only hears their clicks. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        ref={attachScroller}
        tabIndex={focusOnOpen ? -1 : undefined}
        role={focusOnOpen ? "region" : undefined}
        aria-label={focusOnOpen ? "Review document" : undefined}
        data-slot="document-scroller"
        onClick={click}
        onKeyUp={(event) => {
          // A key in a field of the margin is not a key on the page's selection.
          if (!(event.target instanceof Element && event.target.closest(MARGIN_SLOT)))
            readSelection();
        }}
        onScroll={follow}
        {...stylex.props(styles.scroller)}
      >
        <div {...stylex.props(styles.column)}>
          {page.rows.map(({ key, block, space, threads, diff }, row) => {
            const starts = !drafted && selected?.start === block.start;
            const showsDraft = draft?.words.start === block.start;
            // The diffs of a review's block. Its threads on a line are in the
            // diff; the others are about the block, and are under it.
            const shown = diff && diffs ? threadsOfDiff(threads, diff) : undefined;
            const beside = shown ? shown.block : threads;
            const table = block.node.tagName === "table";
            return (
              <div
                key={key}
                data-md-row
                {...stylex.props(
                  styles.row,
                  styles[SPACE[space]],
                  (shown || table) && styles.rowWide,
                )}
              >
                {shown ? (
                  <div data-slot="document-diff">
                    <DiffBlock
                      paths={diff!}
                      diffs={diffs!}
                      loading={diffsLoading}
                      found={
                        went?.kind === "code" && went.row === row
                          ? { path: went.path, go: find.go }
                          : undefined
                      }
                      threads={threads}
                      wiring={{
                        ...wiring,
                        onComment:
                          onChange &&
                          ((anchor, quote, body) => commentLines(block, anchor, quote, body)),
                      }}
                    />
                  </div>
                ) : (
                  <div
                    data-md-start={block.start}
                    data-md-end={block.end}
                    {...stylex.props(styles.prose, table && styles.table)}
                  >
                    <Block
                      block={block}
                      idPrefix={idPrefix}
                      wikiLinks={wikiLinks}
                      fileLinks={Boolean(onFileLink)}
                      vaultDocument={vaultDocument}
                      page
                      activeComment={
                        active !== undefined && block.comments.includes(active) ? active : undefined
                      }
                    />
                    {about && block.start === page.title?.line && (
                      <div data-slot="document-about" data-md-skip {...stylex.props(styles.about)}>
                        {about}
                        {files > 0 && ` · ${files} ${files === 1 ? "file" : "files"}`}
                      </div>
                    )}
                  </div>
                )}
                {(beside.length > 0 || starts || showsDraft) && (
                  <div
                    data-slot="document-margin"
                    {...stylex.props(
                      styles.margin,
                      (showsDraft || (!starts && beside[0]?.id === active)) &&
                        styles.marginOpenFirst,
                      (shown || table) && styles.marginUnder,
                    )}
                  >
                    {starts && (
                      <CommentStart
                        refused={selected.refused}
                        onStart={() => {
                          setDraft({ words: selected, source: markdown });
                          setSelected(undefined);
                          open(undefined);
                        }}
                      />
                    )}
                    {showsDraft && commentEditor}
                    {beside.map(thread)}
                  </div>
                )}
              </div>
            );
          })}
          {diffs && absent && absent.length > 0 && (
            <DiffBlock paths={absent} diffs={diffs} draftOnly threads={[]} wiring={wiring} />
          )}
          {drafted && !draft && (
            <div data-slot="document-detached" {...stylex.props(styles.detached)}>
              {commentEditor}
            </div>
          )}
          {page.detached.length > 0 && (
            <div data-slot="document-detached" {...stylex.props(styles.detached)}>
              <div {...stylex.props(styles.detachedList)}>
                <div {...stylex.props(styles.detachedLabel)}>
                  {page.detached.length === 1
                    ? "A comment whose words are gone from the text"
                    : "Comments whose words are gone from the text"}
                </div>
                {page.detached.map(thread)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
  return diffs ? <CodeWorkers>{view}</CodeWorkers> : view;
}

// The parts of the page that do their own work with a click and a key.
const MARGIN_SLOT =
  '[data-slot="document-margin"], [data-slot="document-detached"], [data-slot="document-diff"]';
// The width of the margin, and the space between it and the text.
const MARGIN = 300;
const GAP = 56;
// The page is narrow when the margin has no room beside the column.
const narrow = "@container (max-width: 915px)";

const styles = stylex.create({
  root: {
    // The find bar floats over its top right corner.
    position: "relative",
    display: "flex",
    alignItems: "stretch",
    height: "100%",
    minHeight: 0,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    containerType: "inline-size",
  },
  // The contents show when the page has room for them and for the margin.
  contents: {
    display: { default: "block", "@container (max-width: 1171px)": "none" },
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 256,
    // A long line of the list is cut: it does not make the list wide.
    minWidth: 0,
    width: 256,
    minHeight: 0,
  },
  // In a review the file list is useful even when comments move below the lines.
  reviewContents: {
    display: { default: "block", "@container (max-width: 899px)": "none" },
    flexBasis: 224,
    width: 224,
  },
  scroller: {
    // The initial scroll target isn't a control or a stop in the Tab order.
    outline: "none",
    flex: "1",
    minWidth: 0,
    overflowY: "auto",
    containerType: "inline-size",
    // The matches of find, by the names in `effects/use-document-find.ts`:
    // the words under the scroller take the colours from it.
    // StyleX writes the rules; its lint rule does not know the pseudo-element yet.
    // oxlint-disable-next-line stylex/valid-styles -- ::highlight() compiles; the rule's list is old
    "::highlight(med-v2-find)": { backgroundColor: tokens.findMatch },
    // oxlint-disable-next-line stylex/valid-styles -- as above
    "::highlight(med-v2-find-on)": { backgroundColor: tokens.findCurrent },
  },
  column: {
    // The column holds its floats: the last thread does not go out of it.
    display: "flow-root",
    boxSizing: "border-box",
    maxWidth: 1116,
    marginInline: "auto",
    paddingTop: { default: 56, [narrow]: 36 },
    paddingInline: { default: 40, [narrow]: 28 },
    paddingBottom: 96,
    fontSize: 15.5,
    lineHeight: "27px",
  },
  // A row starts under the text of the row before it, and not under that
  // row's threads: a long thread goes on beside the rows that follow.
  row: { clear: "left" },
  // A row of diffs or a table takes the margin too, so it starts under every thread above it.
  rowWide: { clear: "both" },
  // The space above a row is inside it: a row that clears a float has no margin above.
  spaceFirst: { paddingTop: 0 },
  spaceSection: { paddingTop: 44 },
  spaceSubsection: { paddingTop: 32 },
  spaceAfterTitle: { paddingTop: 20 },
  spaceAfterHeading: { paddingTop: 12 },
  spaceBlock: { paddingTop: 16 },
  // The column of text, with room beside it for the threads.
  prose: {
    float: { default: "left", [narrow]: "none" },
    width: { default: `min(680px, 100% - ${MARGIN + GAP}px)`, [narrow]: "auto" },
    maxWidth: 680,
    minWidth: 0,
  },
  table: { float: "none", width: "auto", maxWidth: "none" },
  // What a review file says about itself, under its title.
  about: { marginTop: 8, fontSize: 13, lineHeight: "20px", color: tokens.faint },
  // The threads of a block: level with its first line (2px above it, as a
  // closed thread has its own space), and 16px under the threads of the
  // blocks before it. A float after the text's float is never above it, and
  // `clear` puts it under the threads before.
  margin: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    float: { default: "right", [narrow]: "none" },
    clear: "right",
    width: { default: MARGIN, [narrow]: "auto" },
    maxWidth: { default: MARGIN, [narrow]: 680 },
    marginTop: { default: -2, [narrow]: 6 },
    marginBottom: { default: 18, [narrow]: 0 },
  },
  // An open thread is a card with space inside it: its first name stays where it was.
  marginOpenFirst: { marginTop: { default: -10, [narrow]: 12 } },
  // Under a row of diffs: the threads that are about the block, as in a narrow page.
  marginUnder: { float: "none", width: "auto", maxWidth: 680, marginTop: 6, marginBottom: 0 },
  // Under the text and the threads. Its space is inside it: a part that
  // clears a float has no margin above.
  detached: { clear: "both", paddingTop: 56 },
  detachedList: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    maxWidth: 680,
    paddingTop: 20,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  detachedLabel: { paddingInline: 16, fontSize: 13, lineHeight: "20px", color: tokens.faint },
});
