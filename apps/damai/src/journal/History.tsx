import { useEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Copy } from "lucide-react";
import { d, t } from "../design/tokens.stylex";

import { Icon, Panel } from "./controls";
import { type JournalEvent } from "./model";
import { type Journal } from "./store";
import { revisionTime, describe } from "./stream";
import type { Target } from "./Document";
const s = stylex.create({
  content: { padding: "0 11px 14px" },
  label: {
    fontSize: d.small,
    color: t.faint,
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
    lineHeight: "1.5",
    fontVariantNumeric: "tabular-nums",
  },
  compare: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,174px),1fr))" },
  block: {
    minWidth: 0,
    margin: "2px 5px 8px",
    padding: 11,
    borderRadius: 12,
    backgroundColor: t.panel,
    fontSize: 14,
  },
  body: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    lineHeight: "1.48",
    maxHeight: 196,
    overflowY: "auto",
    userSelect: "text",
    WebkitUserSelect: "text",
  },
  rule: { marginTop: 12, paddingTop: 9, borderTop: "1px solid var(--border)" },
  transcript: {
    marginTop: 6,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    color: t.muted,
    fontSize: d.small,
    fontWeight: 530,
  },
  excerpt: { display: "block", width: "100%", textAlign: "left", lineHeight: "1.5" },
  title: { fontWeight: 575, display: "block", marginBottom: 3 },
  resolve: { marginTop: 10, fontSize: d.ui, color: t.accent, fontWeight: 550, paddingBlock: 6 },
  error: { padding: 12, color: t.danger },
  note: { fontSize: d.ui, color: t.muted, padding: "0 10px 12px", lineHeight: "1.5" },
});
export function History({
  db,
  id,
  mobile,
  close,
  edit,
  preview,
}: {
  db: Journal;
  id: string;
  mobile: boolean;
  close: () => void;
  edit: (e: JournalEvent, parents?: JournalEvent[]) => void;
  preview: (target: Target) => void;
}) {
  const [data, set] = useState<{ rows: JournalEvent[]; tips: JournalEvent[] }>();
  const [compare, toggle] = useState(false);
  const [error, report] = useState("");
  const fail = (e: unknown) => report(describe(e));
  useEffect(() => {
    let ticket = 0;
    const refresh = async () => {
      const t = ++ticket;
      const [head, rows] = await Promise.all([db.head(id), db.versions(id)]);
      if (t === ticket && head) set({ rows, tips: rows.filter((r) => head.tips.includes(r.id)) });
    };
    const stop = db.subscribe((n) => {
      if (n.messages.includes(id)) void refresh().catch(fail);
    });
    void refresh().catch(fail);
    return () => {
      stop();
      ticket++;
    };
  }, [db, id]);
  const latest = data?.rows[0],
    conflict = !!data && data.tips.length > 1;
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    close();
  };
  return (
    <Panel mobile={mobile} title="Entry history" close={close}>
      <div {...stylex.props(s.content)}>
        {error && (
          <div {...stylex.props(s.error)} role="alert">
            {error}
          </div>
        )}
        {data && latest && (
          <>
            {conflict && (
              <div {...stylex.props(s.note)}>
                {data.tips.length === 2 ? "Two" : data.tips.length} edits were made independently.
                Choose a version to edit. All versions stay in history.
              </div>
            )}
            {conflict && (
              <button {...stylex.props(s.resolve)} onClick={() => toggle(!compare)}>
                {compare ? "All revisions" : "Compare current edits"}
              </button>
            )}
            <div {...stylex.props(compare && conflict && s.compare)}>
              {(compare && conflict ? data.tips : data.rows).map((row, i) => {
                const body = row.body;
                const transcript = body.kind === "voice" ? body.transcript : undefined;
                const label =
                  body.kind === "place"
                    ? body.label || "Location"
                    : body.kind === "photos"
                      ? body.photos[0].name
                      : body.kind === "voice"
                        ? "Voice message"
                        : "";
                const selected = data.tips.includes(row);
                return (
                  <div key={row.id} {...stylex.props(s.block)}>
                    <div {...stylex.props(s.label)}>
                      <time
                        dateTime={new Date(row.editedAt).toISOString()}
                        title={
                          new Date(row.editedAt).toISOString() +
                          " · UTC" +
                          (row.offset < 0 ? "−" : "+") +
                          String(Math.floor(Math.abs(row.offset) / 60)).padStart(2, "0") +
                          ":" +
                          String(Math.abs(row.offset) % 60).padStart(2, "0")
                        }
                      >
                        {revisionTime(row)}
                        {row.source && !row.parents.length ? " · Telegram" : ""}
                      </time>
                      {selected && (i ? " · Concurrent edit" : " · Current")}
                    </div>
                    <div {...stylex.props(s.body)}>
                      {body.kind === "document" ? (
                        <button
                          {...stylex.props(s.excerpt)}
                          onClick={() =>
                            preview({
                              row,
                              readOnly: true,
                              parents: conflict && !selected ? undefined : data.tips,
                            })
                          }
                        >
                          <span {...stylex.props(s.title)}>{body.title}</span>
                          {body.text}
                        </button>
                      ) : (
                        body.text || label
                      )}
                    </div>
                    {transcript?.trim() && (
                      <>
                        <div {...stylex.props(s.transcript)}>
                          Transcript
                          <Icon
                            glyph={Copy}
                            size={15}
                            label="Copy transcript"
                            onClick={() => void copy(transcript).catch(fail)}
                          />
                        </div>
                        <div
                          role="region"
                          aria-label="Transcript"
                          tabIndex={0}
                          dir="auto"
                          {...stylex.props(s.body)}
                        >
                          {transcript}
                        </div>
                      </>
                    )}
                    {(conflict ? selected : i > 0) && (
                      <button {...stylex.props(s.resolve)} onClick={() => edit(row, data.tips)}>
                        Edit from here
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
