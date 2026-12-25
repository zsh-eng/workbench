import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import { sessionSnapshotToStreamStore } from "@/v2/app/daemon-adapter";
import type { ReadingPositions } from "@/v2/behaviors/scroll-anchor";
import { Button } from "@/v2/primitives/controls";
import { SessionThreadView } from "@/v2/primitives/SessionThreadView";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";
import type { SessionItem } from "@/web/data/session-store";

type Agent = Extract<SessionItem, { kind: "tool" }> & { parentId: string | null };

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
  agents,
  active,
  select,
  seq,
  now,
}: {
  agents: Agent[];
  active: Agent | undefined;
  select: (id: string | null) => void;
  seq: number;
  now: number;
}) {
  const [positions] = useState<ReadingPositions>(() => new Map());
  const child = useMemo(
    () =>
      active &&
      sessionSnapshotToStreamStore(
        active.id,
        {
          items: active.items,
          running: active.call.status === "in_progress" || active.call.status === "pending",
          plan: active.plan ?? [],
          toolCalls: 0,
        },
        { seq },
      ),
    [active, seq],
  );
  if (!agents.length) return null;
  return (
    <>
      <nav aria-label="Session and subagents" {...stylex.props(styles.bar)}>
        {active ? (
          <>
            <Button variant="ghost" onClick={() => select(active.parentId)} xstyle={styles.button}>
              <V2Icon name="arrow-left" size={14} /> Back to parent
            </Button>
            <span {...stylex.props(text.truncate)}>{active.call.title}</span>
          </>
        ) : (
          <>
            <span>Subagents</span>
            {agents.map((agent) => (
              <Button
                key={agent.id}
                variant="ghost"
                title={agent.call.title}
                onClick={() => select(agent.id)}
                xstyle={styles.button}
              >
                <V2Icon name="fork" size={13} />
                <span {...stylex.props(text.truncate)}>{agent.call.title}</span>
              </Button>
            ))}
          </>
        )}
      </nav>
      {child && (
        <SessionThreadView
          key={child.threadId}
          positions={positions}
          height="100%"
          store={child}
          now={now}
          hideComposer
          triggerOptions={[]}
        />
      )}
    </>
  );
}

const styles = stylex.create({
  bar: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingInline: 16,
    paddingBlock: 4,
    overflowX: "auto",
    color: tokens.muted,
    fontSize: 12,
    flexShrink: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  button: { maxWidth: 240, flexShrink: 0, color: tokens.text, fontSize: 12 },
});
