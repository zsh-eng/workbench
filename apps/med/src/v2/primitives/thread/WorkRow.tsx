import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { TurnBlock } from "@/v2/behaviors/stream-store";
import { V2Icon } from "@/v2/theme/icons";
import { motion, text } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

type ToolBlock = Extract<TurnBlock, { kind: "tool" }>;

export interface WorkMatch {
  id: string;
  detail: boolean;
  target: { readonly turnId: string };
}

/** One step of a turn's work: a tool call or a thought. It opens to show its detail. */
export function WorkRow({ block, find }: { block: ToolBlock; find?: WorkMatch }) {
  const reveal = find?.detail ? find.target : undefined;
  // Find opens the row once. It stays readable on Escape and the
  // disclosure can still close it while Find is open.
  const [open, setOpen] = useState(Boolean(reveal));
  const [revealed, setRevealed] = useState(reveal);
  if (revealed !== reveal) {
    setRevealed(reveal);
    if (reveal) setOpen(true);
  }
  // "Read" and "Read src/search.ts" say the verb once.
  const target = block.summary.startsWith(`${block.name} `)
    ? block.summary.slice(block.name.length + 1)
    : block.summary;
  return (
    <>
      <button
        type="button"
        data-slot="tool-summary"
        disabled={!block.detail}
        aria-expanded={block.detail ? open : undefined}
        onClick={() => setOpen(!open)}
        {...stylex.props(styles.row)}
      >
        <span
          {...stylex.props(
            styles.rowIcon,
            block.status === "running" && styles.rowIconRunning,
            block.status === "error" && styles.rowIconError,
          )}
        >
          <V2Icon name={block.name === "Thought" ? "review" : "terminal"} size={14} />
        </span>
        <span
          {...stylex.props(find && !find.detail ? styles.wrap : text.truncate, styles.rowLabel)}
        >
          <span {...stylex.props(styles.rowVerb)}>{block.name}</span> {target}
        </span>
        {block.detail && (
          <V2Icon
            name="chevron"
            size={12}
            xstyle={[styles.chevron, !open && styles.chevronClosed]}
          />
        )}
      </button>
      {open && block.detail && (
        <pre data-slot="tool-detail" {...stylex.props(text.mono, styles.rowDetail)}>
          {block.detail}
        </pre>
      )}
    </>
  );
}

/** A finished turn's work folded into one "Worked for" row. */
export function FoldRow({
  label,
  open,
  onToggle,
}: {
  label: string;
  open: boolean;
  onToggle: (row: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      data-slot="turn-work"
      aria-expanded={open}
      onClick={(event) => onToggle(event.currentTarget)}
      {...stylex.props(styles.row, styles.fold)}
    >
      <span>{label}</span>
      <V2Icon name="chevron" size={12} xstyle={[styles.chevron, !open && styles.chevronClosed]} />
      <span {...stylex.props(styles.rule)} />
    </button>
  );
}

/** The row that an empty thread shows while its first view loads. */
export function LoadingRow() {
  return (
    <div role="status" {...stylex.props(styles.row, styles.loading, motion.delayed)}>
      Loading the thread…
    </div>
  );
}

/** Quiet live activity line shown at the foot of a streaming turn. */
export function WorkingRow() {
  return (
    <div role="status" data-slot="working-row" {...stylex.props(styles.row, styles.working)}>
      <span aria-hidden="true" {...stylex.props(styles.workingDot, motion.pulse)} />
      <span>Working…</span>
    </div>
  );
}

const styles = stylex.create({
  // The shared row of a turn's work: the fold, a tool call, a thought.
  row: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    minWidth: 0,
    minHeight: 28,
    paddingBlock: 3,
    paddingInline: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover:not(:disabled)": tokens.text },
    fontFamily: font.ui,
    fontSize: 12.5,
    lineHeight: 1.5,
    textAlign: "left",
    cursor: { default: "pointer", ":disabled": "default" },
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  // A finished turn's work in one quiet row, with a hairline to the column's edge.
  fold: {
    gap: 6,
    color: { default: tokens.faint, ":hover": tokens.muted },
    fontSize: 11.5,
    fontVariantNumeric: "tabular-nums",
  },
  rule: { flex: "1", height: 1, backgroundColor: tokens.line },
  chevron: {
    flexShrink: 0,
    color: tokens.faint,
    transform: "rotate(0deg)",
    transitionProperty: "transform",
    transitionDuration: { default: "150ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    transitionTimingFunction: ease.out,
  },
  chevronClosed: { transform: "rotate(-90deg)" },
  rowIcon: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 16,
    flexShrink: 0,
    color: tokens.faint,
  },
  rowIconRunning: { color: tokens.accent },
  rowIconError: { color: tokens.red },
  wrap: { overflowWrap: "anywhere" },
  rowLabel: { flex: "1", minWidth: 0 },
  rowVerb: { color: tokens.text, fontWeight: 500 },
  rowDetail: {
    marginBlock: 4,
    marginRight: 0,
    marginLeft: 24,
    maxHeight: 220,
    overflow: "auto",
    paddingBlock: 9,
    paddingInline: 11,
    borderRadius: radius.sm,
    backgroundColor: tokens.panel,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    color: tokens.text,
    fontSize: 11.5,
    lineHeight: 1.6,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  loading: { color: tokens.faint, cursor: "default" },
  working: { color: tokens.muted, cursor: "default" },
  workingDot: {
    width: 7,
    height: 7,
    marginInlineStart: 2,
    borderRadius: "50%",
    backgroundColor: tokens.accent,
    flexShrink: 0,
  },
});
