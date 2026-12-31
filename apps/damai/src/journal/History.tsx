import { useEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Copy, Download, History as Clock, PenLine, Reply } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { saveAs } from "../vault/transfer";
import { Icon, Option, Sheet } from "./controls";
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
  block: {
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
  reply,
  preview,
  expanded = false,
}: {
  db: Journal;
  id: string;
  mobile: boolean;
  close: () => void;
  edit: (e: JournalEvent, parents?: JournalEvent[]) => void;
  reply?: (row: JournalEvent) => boolean;
  preview: (target: Target) => void;
  expanded?: boolean;
}) {
  const [data, set] = useState<{ rows: JournalEvent[]; tips: JournalEvent[] }>();
  const [all, show] = useState(expanded);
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
  const copyEntry = async (e: JournalEvent) =>
    copy(e.body.kind === "document" ? await db.markdown(e) : e.body.text);
  const save = async (item: JournalEvent) => {
    const body = item.body;
    if (body.kind === "place" || body.kind === "text") return;
    const files =
      body.kind === "photos"
        ? body.photos.map((p) => ({ file: p.file, name: p.name }))
        : [
            {
              file: body.file,
              name:
                body.kind === "document"
                  ? body.title + ".md"
                  : "Recording." +
                    (body.file.type === "audio/mp4"
                      ? "m4a"
                      : body.file.type === "audio/ogg"
                        ? "ogg"
                        : "webm"),
            },
          ];
    for (const entry of files) {
      const blob = await db.object(entry.file);
      if (!blob) throw Error("The original file hasn’t downloaded yet.");
      if (!(await saveAs(blob, entry.name.replace(/[\p{Cc}/\\?%*:|"<>]/gu, "-")))) return;
    }
    close();
  };
  return (
    <Sheet mobile={mobile} title={all ? "Entry history" : "Entry"} close={close}>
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
            {(all || conflict ? data.rows : [latest]).map((row, i) => {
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
                    {revisionTime(row)}
                    {selected && (i ? " · Concurrent edit" : all || conflict ? " · Current" : "")}
                  </div>
                  <div {...stylex.props(s.body)}>
                    {body.kind === "document" ? (
                      <button
                        {...stylex.props(s.excerpt)}
                        onClick={() => preview({ row, readOnly: true })}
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
                  {conflict && selected && (
                    <button {...stylex.props(s.resolve)} onClick={() => edit(row, data.tips)}>
                      Edit from here
                    </button>
                  )}
                </div>
              );
            })}
            {!all && reply && (
              <Option
                glyph={Reply}
                label="Reply"
                onClick={() => {
                  if (reply(latest)) close();
                  else report("Finish the current Journal action before replying.");
                }}
              />
            )}
            {!all && !conflict && (
              <Option
                glyph={PenLine}
                label={
                  latest.body.kind === "document"
                    ? "Edit document"
                    : latest.body.kind === "text"
                      ? "Edit"
                      : "Edit caption"
                }
                onClick={() => edit(latest)}
              />
            )}
            {!all && <Option glyph={Clock} label="History" onClick={() => show(true)} />}
            {!all && (latest.body.text || latest.body.kind === "document") && (
              <Option
                glyph={Copy}
                label="Copy text"
                onClick={() => void copyEntry(latest).catch(fail)}
              />
            )}
            {!all && latest.body.kind !== "text" && latest.body.kind !== "place" && (
              <Option
                glyph={Download}
                label={latest.body.kind === "document" ? "Export Markdown" : "Save original"}
                onClick={() => void save(latest).catch(fail)}
              />
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
