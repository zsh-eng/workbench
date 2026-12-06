import * as stylex from "@stylexjs/stylex";
import { useId, useMemo, useRef, useState, type MouseEvent } from "react";
import { commentTime, currentHeading, marginsBefore, pageOf } from "@/v2/behaviors/document-page";
import { parseMarkdown, type MarkdownKind } from "@/v2/behaviors/markdown";
import { addReply, setResolved } from "@/v2/behaviors/markdown-comments";
import {
  commentOnSelection,
  earlierPlaces,
  type SelectedWords,
} from "@/v2/behaviors/selection-comment";
import { Block, openLink } from "@/v2/primitives/markdown/Block";
import { readPageSelection } from "@/v2/primitives/markdown/selection";
import {
  CommentDraft,
  CommentStart,
  CommentThreadView,
} from "@/v2/primitives/markdown/CommentThread";
import { DocumentContents } from "@/v2/primitives/markdown/DocumentContents";
import { tokens } from "@/v2/theme/tokens.stylex";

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
 * one is long: the page places it with CSS anchors, so the text keeps its
 * rhythm and nothing is measured. In a narrow place the contents go, and the
 * threads are under their block: a closed one is one line.
 *
 * The page keeps which thread is open and a reply that is not sent yet. Give
 * another file another `key`.
 */
export function DocumentView({
  markdown,
  kind = "document",
  author = "You",
  onChange,
  vaultDocument,
  onWikiLink,
  onFileLink,
}: {
  markdown: string;
  kind?: MarkdownKind;
  /** The reader's name on a reply. */
  author?: string;
  /** The file with a reply or a new state of a thread. Without it the threads are read only. */
  onChange?: (markdown: string) => void;
  vaultDocument?: string;
  onWikiLink?: (target: string) => void;
  onFileLink?: (href: string) => void;
}) {
  const idPrefix = useId();
  const wikiLinks = Boolean(onWikiLink);
  const page = useMemo(
    () => pageOf(parseMarkdown(markdown, { kind, wikiLinks, comments: true })),
    [markdown, kind, wikiLinks],
  );
  const [opened, setOpened] = useState<string>();
  // The thread that closed last: its line takes the focus back.
  const [closed, setClosed] = useState<string>();
  const [current, setCurrent] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  // The words that the reader selected in one block, and then the comment
  // that the reader writes on them. Neither is in the file yet.
  const [picked, setSelected] = useState<SelectedWords & { of: string; refused?: string }>();
  // The words were selected in a text of the file: in a new text they are not selected.
  const selected = picked?.of === markdown ? picked : undefined;
  const [drafted, setDraft] = useState<{ words: SelectedWords; refused?: string }>();
  // The file changed under a comment that is not sent, and its block is gone: so is the comment.
  const draft = page.rows.some((row) => row.block.start === drafted?.words.start)
    ? drafted
    : undefined;
  if (drafted && !draft) setDraft(undefined);
  // The section that the reader chose in the contents, and where the page then was.
  const chosen = useRef<{ id: string; top: number }>(undefined);
  // A thread that is gone from the file is not open: a new thread with its id starts closed.
  const active = page.threads.some((given) => given.id === opened) ? opened : undefined;
  if (opened !== undefined && active === undefined) setOpened(undefined);
  const open = (id: string | undefined) => {
    setOpened(id);
    setClosed(undefined);
  };
  const close = (id: string) => {
    setOpened(undefined);
    setClosed(id);
  };
  // The names of the page's CSS anchors: a block's, and its threads'.
  const anchors = `--md-${idPrefix.replace(/[^a-z\d]/gi, "")}`;
  // A comment that the reader starts has a place in the margin, as a thread has.
  const starting = draft?.words.start ?? selected?.start;
  const before = marginsBefore(
    page.rows,
    starting === undefined ? undefined : page.rows.findIndex((row) => row.block.start === starting),
  );
  const headings = page.title
    ? [page.title, ...page.outline.map((item) => item.heading)]
    : page.outline.map((item) => item.heading);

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
    const edit = commentOnSelection(
      markdown,
      draft.words,
      { author, at: commentTime(new Date()), body },
      { kind, wikiLinks },
    );
    if (!edit.ok) {
      setDraft({ ...draft, refused: edit.reason });
      return;
    }
    onChange?.(edit.markdown);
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
    const next = addReply(markdown, id, { author, at: commentTime(new Date()), body });
    if (next !== undefined) onChange?.(next);
  };
  const resolve = (id: string, resolved: boolean) => {
    const next = setResolved(markdown, id, resolved);
    if (next === undefined) return;
    onChange?.(next);
    // A resolved thread is done: it closes to its one line.
    if (resolved) close(id);
  };
  const thread = (given: (typeof page.threads)[number]) => (
    <CommentThreadView
      key={given.id}
      thread={given}
      active={active === given.id}
      takesFocus={closed === given.id}
      onOpen={open}
      onClose={() => close(given.id)}
      onFocusLeft={() => setClosed(undefined)}
      onReply={onChange && reply}
      onResolve={onChange && resolve}
    />
  );

  return (
    // A selection that the pointer ends beside the text is read here.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div data-slot="document-view" onMouseUp={readSelection} {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.contents)}>
        <DocumentContents
          page={page}
          current={current ?? headings[0]?.id}
          active={active}
          onHeading={(id) => {
            bring(document.getElementById(idPrefix + id), 32);
            // A short last section cannot come up to the top: it is the current one all the same.
            chosen.current = { id, top: scroller.current?.scrollTop ?? 0 };
            setCurrent(id);
          }}
          onThread={(id) => {
            open(id);
            const view = scroller.current;
            bring(
              view?.querySelector(`mark[data-comment="${CSS.escape(id)}"]`) ??
                view?.querySelector(`[data-comment-thread="${CSS.escape(id)}"]`),
              (view?.clientHeight ?? 0) / 3,
            );
          }}
        />
      </div>
      {/* The links and the marked words inside are the controls; the page only hears their clicks. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        ref={scroller}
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
          {page.rows.map(({ block, space, threads }, at) => {
            const starts = !draft && selected?.start === block.start;
            const drafts = draft?.words.start === block.start;
            return (
              // A row with threads is named by its first thread: when the text
              // above it changes, the row stays, and a reply that is not sent
              // yet stays with it.
              <div
                key={threads[0] ? `thread:${threads[0].id}` : block.key}
                data-md-row
                {...stylex.props(styles[SPACE[space]])}
              >
                <div
                  data-md-start={block.start}
                  data-md-end={block.end}
                  {...stylex.props(styles.prose, styles.named(`${anchors}-b${at}`))}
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
                </div>
                {(threads.length > 0 || starts || drafts) && (
                  <div
                    data-slot="document-margin"
                    {...stylex.props(
                      styles.margin,
                      styles.named(`${anchors}-t${at}`),
                      styles.placed(`${anchors}-b${at}`, `${anchors}-t${before[at] ?? "none"}`),
                      (drafts || (!starts && threads[0]?.id === active)) && styles.marginOpenFirst,
                    )}
                  >
                    {starts && (
                      <CommentStart
                        refused={selected.refused}
                        onStart={() => {
                          setDraft({ words: selected });
                          setSelected(undefined);
                          open(undefined);
                        }}
                      />
                    )}
                    {drafts && (
                      <CommentDraft
                        words={draft.words.words}
                        refused={draft.refused}
                        onSend={comment}
                        onCancel={() => {
                          setDraft(undefined);
                          setSelected(undefined);
                        }}
                      />
                    )}
                    {threads.map(thread)}
                  </div>
                )}
              </div>
            );
          })}
          {page.detached.length > 0 && (
            <div data-slot="document-detached" {...stylex.props(styles.detached)}>
              <div {...stylex.props(styles.detachedLabel)}>
                {page.detached.length === 1
                  ? "A comment whose words are gone from the text"
                  : "Comments whose words are gone from the text"}
              </div>
              {page.detached.map(thread)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const MARGIN_SLOT = '[data-slot="document-margin"], [data-slot="document-detached"]';
// The width of the margin, and the space between it and the text.
const MARGIN = 300;
const GAP = 56;
// The page is narrow when the margin has no room beside the column.
const narrow = "@container (max-width: 915px)";

const styles = stylex.create({
  root: {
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
  scroller: {
    flex: "1",
    minWidth: 0,
    overflowY: "auto",
    containerType: "inline-size",
  },
  column: {
    position: "relative",
    boxSizing: "border-box",
    maxWidth: 1116,
    marginInline: "auto",
    paddingTop: { default: 56, [narrow]: 36 },
    paddingInline: { default: 40, [narrow]: 28 },
    paddingBottom: 96,
    fontSize: 15.5,
    lineHeight: "27px",
  },
  spaceFirst: { marginTop: 0 },
  spaceSection: { marginTop: 44 },
  spaceSubsection: { marginTop: 32 },
  spaceAfterTitle: { marginTop: 20 },
  spaceAfterHeading: { marginTop: 12 },
  spaceBlock: { marginTop: 16 },
  // The column of text, with room beside it for the threads.
  prose: {
    width: { default: `min(680px, 100% - ${MARGIN + GAP}px)`, [narrow]: "auto" },
    maxWidth: 680,
    minWidth: 0,
  },
  // oxlint-disable-next-line stylex/valid-styles -- CSS anchor positioning: the rule does not know the property yet
  named: (name: string) => ({ anchorName: name }),
  placed: (block: string, before: string) => ({ "--md-block": block, "--md-before": before }),
  // The threads of a block: level with its first line, and under the threads
  // of the blocks before it. The first of a page has no thread before it.
  margin: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    position: { default: "absolute", [narrow]: "static" },
    top: `max(calc(anchor(var(--md-block) top) - 2px), calc(anchor(var(--md-before) bottom, 0px) + 16px))`,
    left: `calc(anchor(var(--md-block) right) + ${GAP}px)`,
    width: { default: MARGIN, [narrow]: "auto" },
    maxWidth: { default: MARGIN, [narrow]: 680 },
    marginTop: { default: 0, [narrow]: 6 },
  },
  // An open thread is a card with space inside it: its first name stays where it was.
  marginOpenFirst: { marginTop: { default: -8, [narrow]: 12 } },
  detached: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    maxWidth: 680,
    marginTop: 56,
    paddingTop: 20,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  detachedLabel: { paddingInline: 16, fontSize: 13, lineHeight: "20px", color: tokens.faint },
});
