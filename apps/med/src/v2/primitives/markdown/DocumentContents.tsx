import * as stylex from "@stylexjs/stylex";
import { fileKey, type ContentsMatches } from "@/v2/behaviors/document-find";
import { threadSummary, type DocumentPage } from "@/v2/behaviors/document-page";
import { tooltip } from "@/v2/primitives/Tooltip";
import { text } from "@/v2/theme/shared";
import { ease, tokens } from "@/v2/theme/tokens.stylex";

/**
 * The contents of a document, beside it: its title, its sections on a thin
 * rail, and its comments. It is type on the page, with no surface. A long
 * list scrolls, with no scrollbar. While the reader finds words in the page,
 * the list is of the matches: each section and each file says how many it has.
 */
export function DocumentContents({
  page,
  matches,
  current,
  active,
  onHeading,
  onFile,
  onThread,
}: {
  page: DocumentPage;
  /** The matches of find in each section and each file, while find has a query. */
  matches?: ContentsMatches;
  /** The id of the heading that the reader is in. */
  current: string | undefined;
  /** The open thread. */
  active: string | undefined;
  onHeading: (id: string) => void;
  /** A file of a review, under its section: `row` is the row of its diff. */
  onFile: (path: string, row: number) => void;
  onThread: (id: string) => void;
}) {
  const open = page.threads.filter((thread) => !thread.resolved);
  const resolved = page.threads.length - open.length;
  // The rail's lines: the files before the first section, then each section
  // and under it the files whose diffs it has.
  const lines = [
    ...page.files.map((file) => ({ item: undefined, file })),
    ...page.outline.flatMap((item) => [
      { item, file: undefined },
      ...item.files.map((file) => ({ item, file })),
    ]),
  ];
  return (
    <nav aria-label="Contents" data-slot="document-contents" {...stylex.props(styles.nav)}>
      {(page.title || lines.length > 0) && (
        <>
          <div {...stylex.props(styles.label)}>{matches ? "Matches" : "Contents"}</div>
          {page.title && (
            <button
              type="button"
              aria-current={current === page.title.id ? "location" : undefined}
              onClick={() => onHeading(page.title!.id)}
              {...stylex.props(styles.item, styles.title)}
            >
              <span {...stylex.props(styles.titleName)}>{page.title.text}</span>
              {matches?.headings.has(page.title.id) && (
                <span {...stylex.props(text.num, styles.titleCount)}>
                  {matches.headings.get(page.title.id)}
                </span>
              )}
            </button>
          )}
          <div {...stylex.props(styles.rail)}>
            {lines.map(({ item, file }, at) => {
              const tick = (
                <span aria-hidden="true" {...stylex.props(styles.tick)}>
                  <span {...stylex.props(styles.tickTop)} />
                  <span
                    {...stylex.props(styles.tickBottom, at === lines.length - 1 && styles.tickEnd)}
                  />
                </span>
              );
              if (file)
                return (
                  <button
                    key={`file:${file.row}:${file.path}`}
                    type="button"
                    data-contents-file={file.path}
                    onClick={() => onFile(file.path, file.row)}
                    {...tooltip(file.path)}
                    {...stylex.props(
                      styles.item,
                      styles.section,
                      matches?.files.has(fileKey(file.row, file.path)) && styles.here,
                    )}
                  >
                    {tick}
                    <span {...stylex.props(text.truncate, styles.sectionName, styles.part)}>
                      {file.path.split("/").pop()}
                    </span>
                    {matches?.files.has(fileKey(file.row, file.path)) && (
                      <span {...stylex.props(text.num, styles.count)}>
                        {matches.files.get(fileKey(file.row, file.path))}
                      </span>
                    )}
                  </button>
                );
              const { heading, depth, comments } = item;
              return (
                <button
                  key={heading.id}
                  type="button"
                  aria-current={current === heading.id ? "location" : undefined}
                  onClick={() => onHeading(heading.id)}
                  {...stylex.props(
                    styles.item,
                    styles.section,
                    // In the list of matches, a section that has some stands out.
                    (matches ? matches.headings.has(heading.id) : current === heading.id) &&
                      styles.here,
                  )}
                >
                  {tick}
                  <span {...stylex.props(styles.sectionName, depth === 1 && styles.part)}>
                    {heading.text}
                  </span>
                  {(matches ? matches.headings.has(heading.id) : comments > 0) && (
                    <span {...stylex.props(text.num, styles.count)}>
                      {matches ? matches.headings.get(heading.id) : comments}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
      {page.threads.length > 0 && (
        <>
          <div {...stylex.props(styles.label, styles.labelNext)}>Comments</div>
          {open.map((thread) => (
            <button
              key={thread.id}
              type="button"
              aria-current={active === thread.id ? "true" : undefined}
              onClick={() => onThread(thread.id)}
              {...stylex.props(
                styles.item,
                styles.comment,
                text.truncate,
                active === thread.id && styles.here,
              )}
            >
              {threadSummary(thread)}
            </button>
          ))}
          {resolved > 0 && <div {...stylex.props(styles.resolved)}>{resolved} resolved</div>}
        </>
      )}
    </nav>
  );
}

const styles = stylex.create({
  // It starts a little under the document's title, not level with it.
  nav: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    height: "100%",
    paddingTop: 155,
    paddingRight: 20,
    paddingBottom: 32,
    paddingLeft: 30,
    overflowY: "auto",
    scrollbarWidth: "none",
    fontSize: 13,
    lineHeight: "16px",
  },
  label: { flexShrink: 0, paddingBottom: 12, fontSize: 13.5, color: tokens.faint },
  labelNext: { marginTop: 38 },
  item: {
    flexShrink: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: 4,
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    textAlign: "left",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 1,
    transitionProperty: "color",
    transitionDuration: "140ms",
    transitionTimingFunction: ease.out,
  },
  title: {
    display: "flex",
    gap: 8,
    paddingBlock: 4,
    fontSize: 14,
    lineHeight: "17px",
    color: tokens.text,
  },
  titleName: { flex: "1", minWidth: 0 },
  titleCount: { fontSize: 12, color: tokens.faint },
  here: { color: tokens.text },
  rail: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    flexShrink: 0,
    paddingTop: 2,
    paddingLeft: 3,
  },
  section: { display: "flex", alignItems: "stretch", minHeight: 26 },
  // The rail: a line down the side, and a tick to each section.
  tick: { display: "flex", flexDirection: "column", flexShrink: 0, width: 9 },
  tickTop: {
    flex: "1",
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.lineStrong,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.lineStrong,
  },
  tickBottom: {
    flex: "1",
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.lineStrong,
  },
  tickEnd: { borderLeftColor: "transparent" },
  sectionName: { flex: "1", minWidth: 0, paddingBlock: 5, paddingLeft: 11 },
  part: { paddingLeft: 23 },
  count: { paddingBlock: 5, fontSize: 12, color: tokens.faint },
  comment: { display: "block", paddingBlock: 5, fontSize: 14, lineHeight: "17px" },
  resolved: {
    flexShrink: 0,
    paddingBlock: 5,
    fontSize: 14,
    lineHeight: "17px",
    color: tokens.faint,
  },
});
