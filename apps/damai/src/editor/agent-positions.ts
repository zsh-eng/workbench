import type { Entry } from "../vault/types";
import type { PresenceView } from "../vault/presence";
import type { ChangeDesc } from "@codemirror/state";

export type AgentMark = Pick<PresenceView, "session" | "label" | "kind" | "seq"> & {
  anchor: number;
  head: number;
  report: number;
  forward?: boolean;
};
export type SelectionJob = {
  key: number;
  request: number;
  base?: Pick<Entry, "kind" | "id" | "snapshot" | "text">;
  agents: readonly PresenceView[];
};
export type SelectionReply = {
  request: number;
  marks: AgentMark[];
  cached: boolean;
  missing?: boolean;
};

// Mirror the stable cursor's association while uncommitted changes exist
// only in the local CodeMirror buffer. Keep a collapsed caret collapsed.
export function mapMark(mark: AgentMark, changes: ChangeDesc): AgentMark {
  if (changes.empty) return mark;
  const { anchor, head } = mark;
  const a = changes.mapPos(anchor, anchor < head || (anchor === head && mark.forward) ? 1 : -1);
  const h = anchor === head ? a : changes.mapPos(head, head < anchor ? 1 : -1);
  if ((a - h) * (anchor - head) < 0) return { ...mark, anchor: h, head: h };
  return a === anchor && h === head ? mark : { ...mark, anchor: a, head: h };
}
