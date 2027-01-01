import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { canonicalModel, type ThreadUsage } from "@/shared/model-usage";
import type { ContextBreakdown } from "@/shared/owned-session";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, radius, tokens } from "@/v2/theme/tokens.stylex";
import { relativeTime, useMinuteClock } from "@/web/data/relative-time";

// What the inspector's Spend and Context sections show: the figure at the
// section's end, and the detail under it while the section is open.

/** The context to show: the host's reading, or what Med's runner reports
 * before the transcript has a request. */
export type ShownContext = Pick<NonNullable<ThreadUsage["context"]>, "used" | "window"> &
  Partial<NonNullable<ThreadUsage["context"]>>;

/** The agent's own /compact: now, or after the turn that runs. */
export interface Compact {
  working: boolean;
  onCompact: () => void;
}

export const dollars = (value: number) =>
  value > 0 && value < 0.01 ? "<$0.01" : `$${value.toFixed(2)}`;

/** 1.25M, 384k, 192: a model's tokens in the spend. */
export const tokenCount = (value: number) =>
  value >= 1_000_000
    ? `${Number((value / 1_000_000).toFixed(value % 1_000_000 ? 2 : 0))}M`
    : value >= 1000
      ? `${Math.round(value / 1000)}k`
      : String(value);

/** 466.9k, 500k, 225: a part of the context. */
function compactTokens(value: number) {
  const short = (number: number, unit: string) => `${number.toFixed(1).replace(/\.0$/, "")}${unit}`;
  if (value >= 1_000_000) return short(value / 1_000_000, "M");
  if (value >= 1000) return short(value / 1000, "k");
  return String(Math.round(value));
}

/** "claude-opus-5-5" as "Opus 5.5", "gpt-6.2-sol" as "GPT-6.2 Sol", and
 * "gemini-4-neon" as "Gemini 4 Neon"; another ID as it is. */
export function modelName(model: string) {
  const id = canonicalModel(model);
  if (id === "antigravity-checkpoint") return "Antigravity checkpoint";
  if (id === "antigravity-unknown") return "Unknown Antigravity model";
  if (id === "gemini-helium") return "Gemini Helium";
  const words = (rest: string) =>
    rest
      .split("-")
      .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
      .join(" ");
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d))?$/.exec(id);
  if (claude) {
    const [, family, major, minor] = claude;
    return `${words(family!)} ${major}${minor ? `.${minor}` : ""}`;
  }
  const gpt = /^gpt-(\d+(?:\.\d+)?)(?:-([a-z][a-z-]*))?$/.exec(id);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${words(gpt[2])}` : ""}`;
  const gemini = /^gemini-(\d+(?:\.\d+)?)-([a-z][a-z-]*)$/.exec(id);
  if (gemini) return `Gemini ${gemini[1]} ${words(gemini[2]!)}`;
  return model;
}

/** The thread's spend, when its agents count tokens. An agent or a fresh
 * session with no counted models would read "$0.00". */
export const countedSpend = (usage: ThreadUsage | null) =>
  usage && usage.spend.models.length > 0 ? usage : null;

/** Near enough to compaction, or to the window's end, to say so. */
const nearFull = (context: ShownContext) =>
  context.used >= 0.8 * (context.compaction?.at ?? context.window);

/** Each model's cost with its tokens under it, the subagents' share, and
 * what the total leaves out. */
export function SpendDetails({ usage }: { usage: ThreadUsage }) {
  const { spend, prices } = usage;
  const unpriced = spend.models.filter((model) => model.cost === null);
  const theirs = spend.models.filter((model) => model.pricedBy && model.cost !== null);
  const pages = [
    { name: "Anthropic", readAt: prices.readAt },
    ...(prices.openai ? [{ name: "OpenAI", readAt: prices.openai.readAt }] : []),
    ...(prices.google ? [{ name: "Google", readAt: prices.google.readAt }] : []),
  ];
  // One date in the note when the price pages were read on the same day.
  const oneDate = pages.every((page) => page.readAt === prices.readAt);
  return (
    <div {...stylex.props(styles.block)}>
      {spend.subagents.count > 0 && (
        <p {...stylex.props(styles.line, styles.note)}>
          {dollars(spend.subagents.cost)} by {spend.subagents.count}{" "}
          {spend.subagents.count === 1 ? "subagent" : "subagents"}
        </p>
      )}
      {spend.models.map((model) => (
        <div key={model.model}>
          <p {...stylex.props(styles.line)}>
            <span
              title={`${model.model}: ${model.requests} ${model.requests === 1 ? "request" : "requests"}${model.webSearches ? `, ${model.webSearches} web searches` : ""}`}
            >
              {modelName(model.model)}
            </span>
            <span>{model.cost === null ? "No price" : dollars(model.cost)}</span>
          </p>
          <p {...stylex.props(styles.line, styles.note)}>
            {[
              `${tokenCount(model.input)} in`,
              `${tokenCount(model.output)} out`,
              `${tokenCount(model.cacheRead)} cache read`,
              `${tokenCount(model.cacheWrite5m + model.cacheWrite1h)} cache write`,
            ].join(" · ")}
          </p>
        </div>
      ))}
      {theirs.length > 0 && (
        <p {...stylex.props(styles.line, styles.note)}>
          {theirs
            .map((model) => `${model.pricedBy}'s own price for ${modelName(model.model)}`)
            .join("; ")}
          .
        </p>
      )}
      {unpriced.length > 0 && (
        <p {...stylex.props(styles.line, styles.note)}>
          No price for {unpriced.map((model) => modelName(model.model)).join(", ")}: not in the
          total.
        </p>
      )}
      {spend.missing.length > 0 && (
        <p {...stylex.props(styles.line, styles.note)}>
          No token counts for {[...new Set(spend.missing)].join(", ")}: not in the total.
        </p>
      )}
      <p
        {...stylex.props(styles.line, styles.note)}
        title={`List prices: ${pages.map((page) => `${page.name} ${page.readAt}`).join(", ")}`}
      >
        Estimate at list prices{oneDate ? ` of ${prices.readAt}` : ""}.
      </p>
    </div>
  );
}

/** The context while its section is folded: the share, and a small meter. */
export function ContextMeter({ context }: { context: ShownContext }) {
  const share = context.window ? Math.min(1, context.used / context.window) : 0;
  return (
    <>
      {Math.round(share * 100)}%
      <span
        role="meter"
        aria-label="Context in use"
        aria-valuemin={0}
        aria-valuemax={context.window}
        aria-valuenow={context.used}
        aria-valuetext={`${Math.round(share * 100)}%`}
        {...stylex.props(styles.meter)}
      >
        <span
          {...stylex.props(
            styles.meterFill(`${share * 100}%`),
            nearFull(context) && styles.meterNear,
          )}
        />
      </span>
    </>
  );
}

type Category = ContextBreakdown["categories"][number];

/** A part's colour: the ones that fill a window most have their own; the
 * rest are grey. */
const COLORS: Record<string, string> = {
  Messages: tokens.accent,
  "System tools": `color-mix(in srgb, ${tokens.red} 55%, ${tokens.warning})`,
  "MCP tools": tokens.green,
  "System prompt": tokens.warning,
};
const colorOf = (category: Category) =>
  category.kind === "free"
    ? tokens.fillStrong
    : category.kind === "buffer" || category.kind === "deferred"
      ? tokens.lineStrong
      : (COLORS[category.name] ?? tokens.faint);

/** What a part's name means, where it is not plain. */
const MEANINGS: Record<string, string> = {
  "MCP tools": "The tools of MCP servers that the agent has loaded",
  "MCP server instructions": "What the MCP servers tell the agent about their tools",
  Skills: "The name and description of each skill the agent can use",
  "Memory files": "CLAUDE.md and the other memory files",
  "Custom agents": "The description of each subagent the agent can start",
  "Autocompact buffer": "Room kept free, so that compaction has space to run",
};

/** The parts in order: those in use, largest first, then the buffer and the
 * free space; the deferred ones apart. */
function parts(breakdown: ContextBreakdown) {
  const used = breakdown.categories
    .filter((category) => category.kind === "used")
    .toSorted((a, b) => b.tokens - a.tokens);
  const rest = breakdown.categories.filter(
    (category) => category.kind === "buffer" || category.kind === "free",
  );
  const deferred = breakdown.categories.filter((category) => category.kind === "deferred");
  return { shown: [...used, ...rest], deferred };
}

/**
 * The open Context section: the share in use over a bar of what fills it;
 * then each part with its tokens, for an agent that Med runs, or else where
 * the window and compaction come from; and the agent's own /compact.
 */
export function ContextDetails({
  context,
  breakdown,
  working,
  compact,
}: {
  context: ShownContext;
  /** What fills the context, from the agent that Med runs. */
  breakdown?: ContextBreakdown;
  /** A turn runs, at whose end the breakdown is read again. */
  working: boolean;
  compact?: Compact;
}) {
  const share = context.window ? context.used / context.window : 0;
  const at = context.compaction?.at;
  const width = (count: number) => `${Math.min(100, (count / context.window) * 100)}%`;
  return (
    <>
      <div {...stylex.props(styles.summary)}>
        <p {...stylex.props(text.num, styles.headline)}>
          <span {...stylex.props(styles.share)}>{Math.round(share * 100)}% used</span>
          <span {...stylex.props(styles.count)}>
            {compactTokens(context.used)} / {compactTokens(context.window)}
          </span>
        </p>
        <div
          role="meter"
          aria-label="Context in use"
          aria-valuemin={0}
          aria-valuemax={context.window}
          aria-valuenow={context.used}
          aria-valuetext={`${Math.round(share * 100)}%`}
          {...stylex.props(styles.bar)}
        >
          {breakdown ? (
            parts(breakdown)
              .shown.filter((category) => category.kind !== "free" && category.tokens > 0)
              .map((category) => (
                <span
                  key={category.name}
                  title={`${category.name}: ${compactTokens(category.tokens)}`}
                  {...stylex.props(styles.segment(width(category.tokens), colorOf(category)))}
                />
              ))
          ) : (
            <span
              {...stylex.props(
                styles.segment(
                  width(context.used),
                  nearFull(context) ? tokens.accent : tokens.muted,
                ),
              )}
            />
          )}
          {!breakdown && at !== undefined && at < context.window && (
            <span
              {...stylex.props(styles.mark(width(at)))}
              title={`Compacts at ${compactTokens(at)}`}
            />
          )}
        </div>
      </div>
      {breakdown ? (
        <ContextParts context={context} breakdown={breakdown} working={working} />
      ) : (
        <ContextNotes context={context} />
      )}
      {compact && (
        <Button variant="ghost" xstyle={styles.compact} onClick={compact.onCompact}>
          {compact.working ? "Compact after this turn" : "Compact now"}
        </Button>
      )}
    </>
  );
}

/** How many tokens, where the window and compaction come from, and whether
 * the session compacted since. */
function ContextNotes({ context }: { context: ShownContext }) {
  const at = context.compaction?.at;
  return (
    <div {...stylex.props(styles.notes)}>
      <p {...stylex.props(styles.line)}>
        <span>
          {context.used.toLocaleString()} of {tokenCount(context.window)} tokens
        </span>
        <span {...stylex.props(styles.note)}>
          {context.windowFrom === "assumed"
            ? "window assumed"
            : context.windowFrom === "agent"
              ? "window from the agent"
              : context.model
                ? `${modelName(context.model)}'s window`
                : ""}
        </span>
      </p>
      {context.compaction && (
        <p {...stylex.props(styles.line)}>
          <span>
            {at === undefined
              ? "Autocompact is off"
              : `Autocompact at ${context.compaction.approximate ? "about " : ""}${tokenCount(at)}`}
          </span>
          <span {...stylex.props(styles.note)} title={context.compaction.from}>
            {context.compaction.from}
          </span>
        </p>
      )}
      {context.compacted && (
        <p {...stylex.props(styles.line, styles.note)}>
          Compacted since; the next request tells the new size.
        </p>
      )}
    </div>
  );
}

interface PartItem {
  key: string;
  name: string;
  title?: string;
  detail?: string;
  tokens: number;
}

/** Each part with its tokens and share, and the lists behind them. */
function ContextParts({
  context,
  breakdown,
  working,
}: {
  context: ShownContext;
  breakdown: ContextBreakdown;
  working: boolean;
}) {
  const now = useMinuteClock(true);
  const { shown, deferred } = parts(breakdown);
  const share = (count: number) =>
    context.window ? `${((count / context.window) * 100).toFixed(1)}%` : "";
  const row = (category: Category, figure: string) => (
    <li key={category.name} {...stylex.props(styles.part)}>
      <span aria-hidden="true" {...stylex.props(styles.swatch(colorOf(category)))} />
      <span
        title={MEANINGS[category.name]}
        {...stylex.props(text.truncate, !!MEANINGS[category.name] && styles.explained)}
      >
        {category.name}
      </span>
      <span {...stylex.props(text.num, styles.number)}>{compactTokens(category.tokens)}</span>
      <span {...stylex.props(text.num, styles.number, styles.percent)}>{figure}</span>
    </li>
  );
  const lists: { label: string; count: number; items: PartItem[] }[] = [
    {
      label: "MCP tools",
      count: breakdown.mcpServers.reduce((sum, server) => sum + server.tools, 0),
      items: breakdown.mcpServers.map((server) => ({
        key: server.name,
        name: server.name,
        detail: `${server.tools} ${server.tools === 1 ? "tool" : "tools"}`,
        tokens: server.tokens,
      })),
    },
    {
      label: "Memory files",
      count: breakdown.memoryFiles.length,
      items: breakdown.memoryFiles.map((file) => ({
        key: file.path,
        name: file.path.split("/").filter(Boolean).slice(-2).join("/"),
        title: file.path,
        tokens: file.tokens,
      })),
    },
    {
      label: "Custom agents",
      count: breakdown.agents.length,
      items: breakdown.agents.map((agent) => ({
        key: agent.name,
        name: agent.name,
        tokens: agent.tokens,
      })),
    },
    {
      label: "Skills",
      count: breakdown.skills.length,
      items: breakdown.skills.map((skill) => ({
        key: skill.name,
        name: skill.name,
        tokens: skill.tokens,
      })),
    },
  ].filter((list) => list.count > 0);
  return (
    <>
      <ul aria-label="What fills the context" {...stylex.props(styles.parts)}>
        {shown.map((category) => row(category, share(category.tokens)))}
      </ul>
      {deferred.length > 0 && (
        <ul
          aria-label="Loaded when the agent uses them"
          title="Loaded when the agent uses them"
          {...stylex.props(styles.parts)}
        >
          {deferred.map((category) => row(category, "—"))}
        </ul>
      )}
      {lists.length > 0 && (
        <div {...stylex.props(styles.lists)}>
          {lists.map((list) => (
            <PartList key={list.label} label={list.label} count={list.count} items={list.items} />
          ))}
        </div>
      )}
      <p {...stylex.props(styles.footer)}>
        Last updated {relativeTime(breakdown.at, Math.max(now, breakdown.at))}.{" "}
        {working ? "Refreshes when this turn ends." : "Refreshes at the end of each turn."}
      </p>
    </>
  );
}

/** One list behind a part, such as each MCP server's tools: folded until its name is pressed. */
function PartList({ label, count, items }: { label: string; count: number; items: PartItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div {...stylex.props(styles.list)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        {...stylex.props(styles.listHead)}
      >
        <V2Icon
          name="chevron"
          size={10}
          xstyle={[styles.listChevron, !open && styles.listChevronFolded]}
        />
        <span {...stylex.props(text.truncate, styles.listName)}>{label}</span>
        <span {...stylex.props(text.num, styles.number)}>{count}</span>
      </button>
      {open && (
        <ul {...stylex.props(styles.items)}>
          {items.map((item) => (
            <li key={item.key} {...stylex.props(styles.item)}>
              <span
                title={item.title ?? item.name}
                {...stylex.props(text.truncate, styles.itemName)}
              >
                {item.name}
              </span>
              {item.detail && <span {...stylex.props(styles.itemDetail)}>{item.detail}</span>}
              <span {...stylex.props(text.num, styles.number)}>{compactTokens(item.tokens)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const styles = stylex.create({
  // Lines of figures: a name at the start, its figure at the end.
  block: { display: "flex", flexDirection: "column", gap: 6, minWidth: 0 },
  line: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: 12,
    rowGap: 2,
    margin: 0,
    color: tokens.text,
    fontSize: 12,
    lineHeight: 1.5,
    fontVariantNumeric: "tabular-nums",
  },
  note: { color: tokens.faint, fontSize: 11.5, minWidth: 0, overflowWrap: "anywhere" },
  notes: { display: "flex", flexDirection: "column", gap: 4 },

  meter: {
    display: "inline-flex",
    width: 44,
    height: 4,
    overflow: "hidden",
    borderRadius: 2,
    backgroundColor: tokens.fillStrong,
  },
  meterFill: (width: string) => ({
    width,
    minWidth: 3,
    borderRadius: 2,
    backgroundColor: tokens.muted,
  }),
  meterNear: { backgroundColor: tokens.accent },

  summary: { display: "flex", flexDirection: "column", gap: 8 },
  headline: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
    margin: 0,
  },
  share: { color: tokens.text, fontSize: 14, fontWeight: 500 },
  count: { color: tokens.muted, fontSize: 12 },
  bar: {
    position: "relative",
    display: "flex",
    gap: 2,
    height: 6,
    overflow: "hidden",
    borderRadius: 3,
    backgroundColor: tokens.fill,
  },
  segment: (width: string, color: string) => ({
    flexShrink: 0,
    width,
    minWidth: 3,
    height: "100%",
    borderRadius: 3,
    backgroundColor: color,
  }),
  // Where compaction starts.
  mark: (left: string) => ({
    position: "absolute",
    insetBlock: 0,
    left,
    width: 2,
    marginLeft: -1,
    backgroundColor: tokens.text,
  }),
  // A text button whose words line up with the lines over it.
  compact: { alignSelf: "flex-start", marginInlineStart: -10, color: tokens.text },

  parts: { display: "flex", flexDirection: "column", gap: 2, margin: 0, padding: 0 },
  part: {
    display: "grid",
    gridTemplateColumns: "12px minmax(0, 1fr) auto 48px",
    alignItems: "center",
    columnGap: 10,
    minHeight: 24,
    listStyleType: "none",
    fontSize: 12.5,
    color: tokens.text,
  },
  swatch: (color: string) => ({
    width: 10,
    height: 10,
    borderRadius: 2,
    backgroundColor: color,
  }),
  explained: {
    textDecorationLine: "underline",
    textDecorationStyle: "dotted",
    textDecorationColor: tokens.faint,
    textUnderlineOffset: 3,
    cursor: "help",
  },
  number: { color: tokens.muted, textAlign: "right", whiteSpace: "nowrap" },
  percent: { color: tokens.faint },
  lists: { display: "flex", flexDirection: "column", gap: 2 },
  list: { minWidth: 0 },
  listHead: {
    display: "grid",
    gridTemplateColumns: "12px minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: 10,
    width: "100%",
    minHeight: 24,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: "inherit",
    fontSize: 12.5,
    textAlign: "left",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  listChevron: {
    justifySelf: "center",
    color: tokens.faint,
    transform: "rotate(0deg)",
    transitionProperty: "transform",
    transitionDuration: "160ms",
    transitionTimingFunction: ease.out,
  },
  listChevronFolded: { transform: "rotate(-90deg)" },
  listName: { minWidth: 0 },
  items: {
    display: "flex",
    flexDirection: "column",
    margin: 0,
    paddingBlock: 2,
    paddingInlineStart: 22,
    paddingInlineEnd: 0,
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    minHeight: 22,
    listStyleType: "none",
    fontSize: 12,
    color: tokens.muted,
  },
  itemName: { flexGrow: 1, minWidth: 0 },
  itemDetail: { color: tokens.faint, fontSize: 11.5, flexShrink: 0 },
  footer: { margin: 0, color: tokens.faint, fontSize: 11.5, lineHeight: 1.5 },
});
