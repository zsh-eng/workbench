import * as stylex from "@stylexjs/stylex";
import type { PullInboxRow } from "@/shared/pull-inbox";
import { pullSigns, pullState, whyTone, type PullTone } from "@/v2/behaviors/pull-inbox";
import { IconButton } from "@/v2/primitives/controls";
import { PageSection } from "@/v2/primitives/Page";
import { tooltip } from "@/v2/primitives/Tooltip";
import { motion } from "@/v2/theme/shared";
import { V2Icon } from "@/v2/theme/icons";
import { pullRow } from "@/v2/theme/markers.stylex";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { relativeTime } from "@/web/data/relative-time";

interface PullRowsProps {
  title: string;
  rows: readonly PullInboxRow[];
  /** The index of the first row in the whole list. */
  offset: number;
  empty: string;
  rowId: (index: number) => string;
  selected: number;
  now: number;
  viewer: string;
  agent: { id: string; name: string } | undefined;
  /** The pull request that opens, what it does now, and why it failed. */
  opening: { url: string; failed?: string; step?: string; done: boolean } | null;
  act: (row: PullInboxRow, how: "open" | "review" | "github") => void;
  onHover: (index: number) => void;
}

/**
 * A section of the list: its name and count, and a line for each pull
 * request. A line says its review's state, why it waits on you, where it
 * is, who wrote it and when it changed; at its end, the selected line's
 * actions, its checks and conflicts, and its size.
 */
export function PullRows({
  title,
  rows,
  offset,
  empty,
  rowId,
  selected,
  now,
  viewer,
  agent,
  opening,
  act,
  onHover,
}: PullRowsProps) {
  const agentName = agent?.name.replace(/ Code$/, "");
  return (
    <PageSection role="group" title={title} count={rows.length}>
      {rows.map((row, at) => {
        const index = offset + at;
        const current = index === selected;
        const state = pullState(row);
        const updated = Date.parse(row.updatedAt);
        const opens = opening?.url === row.url ? opening : null;
        const signs = pullSigns(row);
        const status = opens && (opens.failed ?? (opens.done ? "Opened" : "Opening…"));
        // An option's content is not read out: its name says what the row shows.
        const label = [
          row.title,
          status ?? row.why,
          state.label,
          `${row.repository} #${row.number}`,
          row.author !== viewer && row.author,
          ...signs.map((sign) => sign.label),
        ]
          .filter(Boolean)
          .join(", ");
        return (
          // The list box has the focus and the keys (`pullKey`); a row never takes it.
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={row.url}
            id={rowId(index)}
            role="option"
            tabIndex={-1}
            aria-selected={current}
            aria-busy={(opens && !opens.failed && !opens.done) || undefined}
            aria-label={label}
            // The list keeps the focus, so its keys act on the selected row.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => act(row, event.metaKey || event.ctrlKey ? "review" : "open")}
            onPointerMove={() => onHover(index)}
            {...stylex.props(styles.row, current && styles.rowSelected, pullRow)}
          >
            <span {...tooltip(state.label)} {...stylex.props(styles.state, tone(state.tone))}>
              <V2Icon name={state.icon} size={15} />
            </span>
            <span {...stylex.props(styles.text)}>
              <span {...stylex.props(styles.title)}>{row.title}</span>
              <span {...stylex.props(styles.facts)}>
                {opens ? (
                  <span
                    {...stylex.props(
                      styles.fact,
                      opens.failed ? styles.bad : styles.opening,
                      !opens.failed && motion.pulse,
                    )}
                  >
                    {opens.failed ?? (opens.done ? "Opened" : `Opening… ${opens.step ?? ""}`)}
                  </span>
                ) : (
                  row.why && (
                    <span {...stylex.props(styles.why, tone(whyTone(row.why)))}>{row.why}</span>
                  )
                )}
                <span {...stylex.props(styles.fact)}>
                  {row.repository} #{row.number}
                  {row.stack?.map((layer) => ` → #${layer.number}`).join("")}
                </span>
                {row.author !== viewer && <span {...stylex.props(styles.fact)}>{row.author}</span>}
                {Number.isFinite(updated) && (
                  <span {...stylex.props(styles.fact)}>{relativeTime(updated, now)}</span>
                )}
              </span>
            </span>
            <span {...stylex.props(styles.end)}>
              {/* The list's keys do what these do (⌘↵, ⌥↵). */}
              <span
                aria-hidden="true"
                {...stylex.props(styles.actions, current && styles.actionsShown)}
              >
                {agent && (
                  <IconButton
                    tabIndex={-1}
                    aria-label={`Review with ${agentName}`}
                    keys="⌘↵"
                    onClick={(event) => {
                      event.stopPropagation();
                      act(row, "review");
                    }}
                  >
                    <V2Icon name={agent.id === "codex" ? "codex" : "sparkle"} size={14} />
                  </IconButton>
                )}
                <IconButton
                  tabIndex={-1}
                  aria-label="On GitHub"
                  keys="⌥↵"
                  onClick={(event) => {
                    event.stopPropagation();
                    act(row, "github");
                  }}
                >
                  <V2Icon name="github" size={14} />
                </IconButton>
              </span>
              {signs.map((sign) => (
                <span
                  key={sign.icon}
                  aria-label={sign.label}
                  {...tooltip(sign.label)}
                  {...stylex.props(styles.sign, tone(sign.tone))}
                >
                  <V2Icon name={sign.icon} size={14} />
                </span>
              ))}
              <span {...stylex.props(styles.size)}>
                <span {...stylex.props(styles.good)}>+{row.additions}</span>
                <span {...stylex.props(styles.bad)}>−{row.deletions}</span>
              </span>
            </span>
          </div>
        );
      })}
      {!rows.length && <p {...stylex.props(styles.empty)}>{empty}</p>}
    </PageSection>
  );
}

const tone = (value: PullTone | undefined) =>
  value === "good"
    ? styles.good
    : value === "bad"
      ? styles.bad
      : value === "ask"
        ? styles.ask
        : value === "wait"
          ? styles.wait
          : null;

/** The page's shape while GitHub first answers: its sections, and bars where
 * the rows' words go. It fades in after 400 ms, so a brief read shows nothing. */
export function PullSkeleton() {
  const sections: [string, [number, number][]][] = [
    [
      "Waiting on you",
      [
        [62, 34],
        [48, 28],
        [70, 38],
      ],
    ],
    [
      "Yours",
      [
        [54, 30],
        [40, 26],
      ],
    ],
  ];
  return (
    // The list says it is busy; its shape is for the eye only.
    <div aria-hidden="true" {...stylex.props(styles.skeleton)}>
      {sections.map(([title, lines]) => (
        <PageSection key={title} title={title}>
          {lines.map(([line, facts]) => (
            <div key={`${line}:${facts}`} {...stylex.props(styles.row, styles.boneRow)}>
              <span {...stylex.props(styles.bone, motion.pulse, styles.boneDot)} />
              <span {...stylex.props(styles.text)}>
                <span {...stylex.props(styles.bone, motion.pulse, styles.boneLine(line))} />
                <span {...stylex.props(styles.bone, motion.pulse, styles.boneFacts(facts))} />
              </span>
              <span {...stylex.props(styles.bone, motion.pulse, styles.boneEnd)} />
            </div>
          ))}
        </PageSection>
      ))}
    </div>
  );
}

const NARROW = "@media (max-width: 520px)";
const appear = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

// Classic's rows (PullRequestsPage.tsx) on one left edge: no card. The hover
// and the selection reach past the column's edge; a hairline between rows
// keeps to the text.
const styles = stylex.create({
  row: {
    position: "relative",
    display: "flex",
    flexWrap: { default: "nowrap", [NARROW]: "wrap" },
    alignItems: "center",
    rowGap: 8,
    columnGap: 12,
    boxSizing: "border-box",
    minHeight: 64,
    marginInline: -12,
    paddingBlock: 12,
    paddingInline: 12,
    borderRadius: radius.row,
    backgroundColor: { default: "transparent", ":hover": tokens.hover },
    cursor: "pointer",
    outline: "none",
    "::before": {
      content: '""',
      position: "absolute",
      top: 0,
      left: 12,
      right: 12,
      height: 1,
      backgroundColor: tokens.line,
    },
  },
  rowSelected: { backgroundColor: { default: tokens.selected, ":hover": tokens.selected } },
  state: { display: "inline-flex", flexShrink: 0, color: tokens.muted },
  text: {
    display: "flex",
    flexDirection: "column",
    gap: 3,
    flex: "1",
    minWidth: { default: 0, [NARROW]: "calc(100% - 28px)" },
  },
  title: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: 14,
    fontWeight: 500,
  },
  facts: {
    display: "flex",
    columnGap: 12,
    overflow: "hidden",
    whiteSpace: "nowrap",
    color: tokens.muted,
    fontSize: 13,
  },
  fact: { flexShrink: 0 },
  why: { flexShrink: 1, overflow: "hidden", textOverflow: "ellipsis", fontWeight: 500 },
  opening: { color: tokens.text },
  end: {
    display: "flex",
    alignItems: "center",
    justifyContent: { default: "flex-end", [NARROW]: "space-between" },
    gap: 10,
    flexShrink: 0,
    boxSizing: "border-box",
    width: { default: "auto", [NARROW]: "100%" },
    paddingInlineStart: { default: 0, [NARROW]: 27 },
  },
  // The actions show on the selected row, and on the row under the pointer.
  actions: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    visibility: {
      default: "hidden",
      [stylex.when.ancestor(":hover", pullRow)]: "visible",
      [NARROW]: "visible",
    },
  },
  actionsShown: { visibility: "visible" },
  sign: { display: "inline-flex" },
  size: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 6,
    minWidth: { default: 76, [NARROW]: "auto" },
    fontFamily: font.mono,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
  },
  good: { color: tokens.green },
  ask: { color: tokens.accent },
  bad: { color: tokens.red },
  wait: { color: tokens.warning },
  empty: { margin: 0, paddingBlock: 22, color: tokens.muted, fontSize: 13 },
  skeleton: {
    animationName: appear,
    animationDuration: "200ms",
    animationDelay: "400ms",
    animationFillMode: "both",
  },
  boneRow: {
    cursor: "default",
    backgroundColor: { default: "transparent", ":hover": "transparent" },
  },
  bone: { display: "block", flexShrink: 0, borderRadius: 4, backgroundColor: tokens.fillStrong },
  boneDot: { width: 16, height: 16, borderRadius: "50%" },
  boneLine: (width: number) => ({ width: `${width}%`, height: 12, marginBlock: 2 }),
  boneFacts: (width: number) => ({ width: `${width}%`, height: 10, marginBlock: 2 }),
  boneEnd: { width: 64, height: 10 },
});
