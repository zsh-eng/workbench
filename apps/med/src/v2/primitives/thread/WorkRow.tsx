import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { isCommand } from "@/v2/behaviors/turn-work";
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

function useDisclosure(reveal?: WorkMatch["target"], initiallyOpen = false) {
  // Find opens the row once. It stays readable on Escape and the
  // disclosure can still close it while Find is open.
  const [open, setOpen] = useState(initiallyOpen || Boolean(reveal));
  const [revealed, setRevealed] = useState(reveal);
  if (revealed !== reveal) {
    setRevealed(reveal);
    if (reveal) setOpen(true);
  }
  return { open, toggle: () => setOpen(!open) };
}

export function WorkRow({
  block,
  live,
  find,
  number,
  calls,
  initiallyOpen,
}: {
  block: ToolBlock;
  live: boolean;
  find?: WorkMatch;
  number?: number;
  calls?: readonly ToolBlock[];
  initiallyOpen?: boolean;
}) {
  // The first call keeps the same button, focus and disclosure state as
  // streamed commands arrive. Keep its detail open inside the new group.
  const { open, toggle } = useDisclosure(
    calls || find?.detail ? find?.target : undefined,
    initiallyOpen,
  );
  const [inspecting, setInspecting] = useState(false);
  const running = calls
    ? calls.some((call) => call.status === "running")
    : block.status === "running";
  const expandable = Boolean(calls || block.detail);
  const command = isCommand(block) || !!block.exchange;
  // "Read" and "Read src/search.ts" say the verb once.
  const target = block.summary.startsWith(`${block.name} `)
    ? block.summary.slice(block.name.length + 1)
    : block.summary;
  function commandLabel() {
    if (block.exchange) {
      if (number && block.detail) return block.detail.replace(/\s+/g, " ").slice(0, 160);
      const label = calls
        ? `${calls.length} ${block.summary.replace(/^Messages/, "messages")}`
        : block.summary.replace(/^Messages/, "Message");
      return block.status === "error" ? `Failed · ${label}` : label;
    }
    if (calls) {
      const noun = calls.every((call) => call.summary === "Run a script") ? "scripts" : "commands";
      return `${running ? "Running" : "Ran"} ${calls.length} ${noun}`;
    }
    if (!command || find) return;
    if (block.summary === "Run a script") {
      if (number) return `Script ${number}`;
      if (block.status === "error") return "Script failed";
      return running ? "Running a script" : "Ran a script";
    }
    if (block.summary === "Write to a running command") return "Command input";
    if (block.status === "error") return `Failed · ${target}`;
    return `${running ? "Running" : "Ran"} ${target}`;
  }
  return (
    <>
      <button
        type="button"
        data-slot={
          block.exchange
            ? calls
              ? "agent-messages"
              : "agent-message"
            : calls
              ? "command-group"
              : "tool-summary"
        }
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => {
          setInspecting(!calls && !open);
          toggle();
        }}
        {...stylex.props(styles.row, command && styles.command)}
      >
        <span {...stylex.props(styles.rowIcon, block.status === "error" && styles.rowIconError)}>
          <V2Icon
            name={block.exchange ? "comments" : block.name === "Thought" ? "review" : "terminal"}
            size={14}
          />
        </span>
        <span
          {...stylex.props(
            find && !find.detail ? styles.wrap : text.truncate,
            !command && styles.rowLabel,
            live && running && styles.gleam,
          )}
        >
          {commandLabel() ?? (
            <>
              <span {...stylex.props(!running && styles.rowVerb)}>{block.name}</span> {target}
            </>
          )}
        </span>
        {expandable && (
          <V2Icon
            name="chevron"
            size={12}
            xstyle={[styles.chevron, !open && styles.chevronClosed]}
          />
        )}
      </button>
      {open && calls && (
        <div {...stylex.props(styles.nested)}>
          {calls.map((call, index) => (
            <div key={call.id} data-turn-block-id={call.id}>
              <WorkRow
                live={false}
                block={call}
                initiallyOpen={index === 0 && inspecting}
                number={index + 1}
                find={find?.id === call.id ? find : undefined}
              />
            </div>
          ))}
        </div>
      )}
      {open &&
        !calls &&
        block.detail &&
        (block.exchange ? (
          <div data-slot="tool-detail" {...stylex.props(styles.messageDetail)}>
            {block.detail}
          </div>
        ) : (
          <pre data-slot="tool-detail" {...stylex.props(text.mono, styles.rowDetail)}>
            {block.detail}
          </pre>
        ))}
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
      <span {...stylex.props(styles.gleam)}>Working…</span>
    </div>
  );
}

const sweep = stylex.keyframes({
  "0%": { backgroundPosition: "100% 50%" },
  "75%": { backgroundPosition: "0% 50%" },
  "100%": { backgroundPosition: "0% 50%" },
});
const animate = "@media (prefers-reduced-motion: no-preference) and (forced-colors: none)";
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
  command: {
    gap: 6,
    color: { default: tokens.faint, ":hover:not(:disabled)": tokens.muted },
    minHeight: { default: 28, "@media (pointer: coarse)": 40 },
  },
  nested: {
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.line,
    marginLeft: 8,
    paddingLeft: 14,
    marginBlock: 3,
  },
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
  rowIconError: { color: tokens.red },
  wrap: { overflowWrap: "anywhere" },
  rowLabel: { flex: "1", minWidth: 0 },
  rowVerb: { color: tokens.text, fontWeight: 500 },
  messageDetail: {
    marginInlineStart: 25,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontSize: 14,
    lineHeight: 1.55,
    paddingBlock: 6,
    color: tokens.text,
  },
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
  gleam: {
    backgroundImage: {
      default: "none",
      [animate]: `linear-gradient(100deg, ${tokens.muted} 40%, ${tokens.text} 50%, ${tokens.muted} 60%)`,
    },
    backgroundSize: "250% 100%",
    backgroundClip: "text",
    color: { default: tokens.muted, [animate]: "transparent" },
    animationName: { default: "none", [animate]: sweep },
    animationDuration: "2.1s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
});
