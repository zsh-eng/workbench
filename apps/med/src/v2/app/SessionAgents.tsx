import * as stylex from "@stylexjs/stylex";
import { useMemo, useRef, useState } from "react";
import { sessionSnapshotToStreamStore } from "@/v2/app/daemon-adapter";
import type { ReadingPositions } from "@/v2/behaviors/scroll-anchor";
import { tooltip } from "@/v2/primitives/Tooltip";
import { SessionThreadView } from "@/v2/primitives/SessionThreadView";
import { text } from "@/v2/theme/shared";
import { font, tokens } from "@/v2/theme/tokens.stylex";
import type { SessionItem } from "@/web/data/session-store";

export type Agent = Extract<SessionItem, { kind: "tool" }> & { parentId: string | null };

export function agentState({ call }: Agent) {
  if (call.status === "failed") return "Failed";
  return call.status === "pending" || call.status === "in_progress" ? "Working" : "Done";
}

/** The transcript already contains each tool's child session. */
export function agentsOf(
  items: SessionItem[],
  agents: Agent[] = [],
  parentId: string | null = null,
) {
  for (const item of items) {
    if (item.kind !== "tool" || !item.items.length) continue;
    agents.push({ ...item, parentId });
    agentsOf(item.items, agents, item.id);
  }
  return agents;
}

/** A child is read-only. Its parent stays mounted with the draft and scroll position. */
export function SessionAgents({
  panelId,
  agents,
  active,
  select,
  seq,
  now,
}: {
  panelId: string;
  agents: Agent[];
  active: Agent | undefined;
  select: (id: string | null) => void;
  seq: number;
  now: number;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [positions] = useState<ReadingPositions>(() => new Map());
  const child = useMemo(
    () =>
      active &&
      sessionSnapshotToStreamStore(
        active.id,
        {
          items: active.items,
          running: agentState(active) === "Working",
          plan: active.plan ?? [],
          toolCalls: 0,
        },
        { seq },
      ),
    [active, seq],
  );
  if (!agents.length) return null;
  // Main stays reachable while long agent names scroll. One Tab stop for the row.
  function tab(agent: Agent | null, index: number) {
    const id = agent?.id ?? null;
    const selected = id === (active?.id ?? null);
    const state = agent && agentState(agent);
    const title = agent?.call.title ?? "Main";
    return (
      <button
        key={id ?? "main"}
        type="button"
        role="tab"
        ref={agent && selected ? revealSelected : undefined}
        id={selected ? panelId + "-tab" : undefined}
        aria-controls={panelId}
        aria-selected={selected}
        aria-label={agent ? title + ", " + state : undefined}
        tabIndex={selected ? 0 : -1}
        {...tooltip(agent ? title + " · " + state : undefined)}
        onClick={() => select(id)}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing)
            return;
          const count = agents.length + 1;
          let next;
          switch (event.key) {
            case "ArrowRight":
              next = (index + 1) % count;
              break;
            case "ArrowLeft":
              next = (index + count - 1) % count;
              break;
            case "Home":
              next = 0;
              break;
            case "End":
              next = count - 1;
              break;
            case "Escape":
              if (!agent) return;
              next = agents.findIndex((a) => a.id === agent.parentId) + 1;
              break;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
          select(agents[next - 1]?.id ?? null);
          list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
        }}
        {...stylex.props(styles.tab, selected && styles.selected)}
      >
        {agent && (
          <span
            aria-hidden="true"
            {...stylex.props(
              styles.dot,
              state === "Working" && styles.live,
              state === "Failed" && styles.failed,
            )}
          />
        )}
        <span {...stylex.props(text.truncate)}>{title}</span>
      </button>
    );
  }
  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label="Session and subagents"
        {...stylex.props(styles.bar)}
      >
        {tab(null, 0)}
        <div {...stylex.props(styles.strip)}>
          {agents.map((agent, index) => tab(agent, index + 1))}
        </div>
      </div>
      {child && (
        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={panelId + "-tab"}
          {...stylex.props(styles.child)}
        >
          <SessionThreadView
            key={child.threadId}
            positions={positions}
            height="100%"
            store={child}
            now={now}
            hideComposer
            triggerOptions={[]}
          />
        </div>
      )}
    </>
  );
}

// Keep the selected child visible on narrow layouts. Scrolling just the strip
// leaves Main, the transcript and the page in place.
function revealSelected(tab: HTMLButtonElement | null) {
  const strip = tab?.parentElement;
  if (!tab || !strip) return;
  const reveal = () => {
    const bounds = tab.getBoundingClientRect();
    const box = strip.getBoundingClientRect();
    if (bounds.left < box.left) strip.scrollLeft += bounds.left - box.left;
    else if (bounds.right > box.right) strip.scrollLeft += bounds.right - box.right;
  };
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(strip);
  return () => observer.disconnect();
}

const styles = stylex.create({
  bar: {
    display: "flex",
    flexShrink: 0,
    minWidth: 0,
    paddingInlineStart: 10,
    boxShadow: `inset 0 -1px 0 ${tokens.line}`,
  },
  strip: {
    display: "flex",
    minWidth: 0,
    overflowX: "auto",
    scrollbarWidth: "none",
    overscrollBehaviorX: "contain",
    paddingInlineEnd: 10,
  },
  tab: {
    display: "flex",
    alignItems: "center",
    gap: 7,
    paddingInline: 11,
    paddingBlock: 0,
    flexShrink: 0,
    height: { default: 36, "@media (pointer: coarse)": 44 },
    maxWidth: "min(232px, 100%)",
    fontFamily: font.ui,
    fontSize: 12.5,
    fontWeight: 500,
    color: { default: tokens.muted, ":hover": tokens.text },
    backgroundColor: "transparent",
    borderWidth: 0,
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: -3,
  },
  selected: { boxShadow: `inset 0 -2px 0 ${tokens.text}`, color: tokens.text },
  dot: {
    width: 6,
    height: 6,
    flexShrink: 0,
    borderRadius: "50%",
    backgroundColor: tokens.lineStrong,
  },
  live: { backgroundColor: tokens.accent },
  failed: { backgroundColor: tokens.red },
  child: { display: "flex", flexDirection: "column", flex: "1", minHeight: 0 },
});
