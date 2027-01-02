import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { d, t } from "../design/tokens.stylex";
import { Panel } from "./controls";
import { documentKey, entryKey, replaceDraft, resumeDraft, type DraftWriter } from "./drafts";
import type { Journal } from "./store";
import type { JournalEvent } from "./model";
import { describe } from "./stream";

export type Selection = { row: JournalEvent; parents?: JournalEvent[] };
type Props = {
  db: Journal;
  mobile: boolean;
  selection: Selection;
  open: (selection: Selection, writer: DraftWriter) => void;
  cancel: () => void;
  fault: (message: string) => void;
};

const s = stylex.create({
  block: { padding: "0 20px 18px", fontSize: d.ui, lineHeight: "1.48", color: t.muted },
  preview: {
    fontSize: d.ui,
    lineHeight: "1.45",
    fontWeight: 505,
    color: t.ink,
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    marginBottom: 7,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "end",
    marginTop: 19,
    gap: 8,
    "@media (pointer:coarse)": { flexDirection: "column-reverse", alignItems: "stretch", gap: 4 },
  },
  action: {
    minHeight: 34,
    fontWeight: 515,
    fontSize: d.ui,
    letterSpacing: "-.01em",
    paddingInline: 12,
    borderRadius: d.l,
    color: t.ink,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    "@media (pointer:coarse)": { minHeight: 46, fontSize: 16 },
  },
  replace: { color: t.danger, marginRight: "auto", "@media (pointer:coarse)": { marginRight: 0 } },
  resume: {
    backgroundColor: t.ink,
    color: t.canvas,
    ":hover": { backgroundColor: t.ink, opacity: 0.9 },
    ":active": { backgroundColor: t.ink, opacity: 0.83 },
  },
  warning: { color: t.danger, marginTop: 9 },
});

// Load exactly one writer for the selected revision. Keep the previous
// editor mounted until the user chooses which revision to actually open.
export function ReviewDraft({ db, selection, mobile, open, cancel, fault }: Props) {
  const [draft, set] = useState<DraftWriter>();
  const [confirm, ask] = useState(false);
  const [busy, lock] = useState(false);
  const [error, report] = useState("");
  const active = useRef(false);
  const { row, parents } = selection;
  useEffect(() => {
    active.current = true;
    let live = true;
    const key = row.body.kind === "document" ? documentKey(row) : entryKey(row);
    void resumeDraft(db, key, row, parents).then(
      (writer) => {
        if (!live) return;
        if (writer.matches(row, parents)) open(selection, writer);
        else set(writer);
      },
      (e) => {
        if (live) {
          cancel();
          fault(describe(e));
        }
      },
    );
    return () => {
      live = false;
      active.current = false;
    };
  }, [db, selection, row, parents, open, cancel, fault]);
  if (!draft?.current) return null;
  const preview = draft.current.title?.trim() || draft.current.text.trim();
  const replace = async () => {
    if (busy) return;
    lock(true);
    try {
      const writer = await replaceDraft(draft, row, parents);
      if (active.current) open(selection, writer);
    } catch (e) {
      if (active.current) {
        report(describe(e));
        lock(false);
      }
    }
  };
  return (
    <Panel
      strip
      title={confirm ? "Discard this draft?" : "Resume your draft?"}
      mobile={mobile}
      close={busy ? undefined : confirm ? () => ask(false) : cancel}
    >
      <div {...stylex.props(s.block)}>
        {preview && <div {...stylex.props(s.preview)}>{preview.slice(0, 180)}</div>}
        This draft started from another version. You can resume it or discard it and edit the
        version you selected.
        {error && (
          <div role="alert" {...stylex.props(s.warning)}>
            {error}
          </div>
        )}
        <div {...stylex.props(s.actions)}>
          <button
            disabled={busy}
            {...stylex.props(s.action, s.replace)}
            onClick={() => (confirm ? void replace() : ask(true))}
          >
            {confirm ? "Discard and replace" : "Replace draft"}
          </button>
          <button
            disabled={busy}
            {...stylex.props(s.action)}
            onClick={confirm ? () => ask(false) : cancel}
          >
            Cancel
          </button>
          {!confirm && (
            <button
              disabled={busy}
              {...stylex.props(s.action, s.resume)}
              onClick={() => open(selection, draft)}
            >
              Resume draft
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}
