import { useEffect, useId, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { d, t } from "../design/tokens.stylex";
import type { JournalBody, JournalReply } from "./model";
import type { Head, Journal } from "./store";
import { excerpt } from "./stream";

const s = stylex.create({
  line: {
    display: "block",
    fontSize: d.ui,
    textAlign: "start",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    overflow: "hidden",
  },
  quote: {
    // Keep the bubble’s size stable while a local lookup or backfill finishes.
    display: "block",
    width: 236,
    maxWidth: "100%",
    minHeight: 32,
    marginBottom: 6,
    padding: "5px 9px",
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: t.accent,
    borderRadius: "3px 8px 8px 3px",
    color: t.accent,
    backgroundColor: t.hover,
    ":hover": { backgroundColor: t.chosen },
    ":disabled": { color: t.muted, cursor: "default" },
    "@media (pointer:coarse)": { minHeight: 40 },
  },
});

function label(body: JournalBody) {
  if (body.kind === "document") return body.title;
  if (body.text.trim()) return body.text;
  if (body.kind === "photos")
    return body.photos.length === 1 ? "Photo" : body.photos.length + " photos";
  if (body.kind === "voice") return body.transcript?.trim() || "Voice message";
  if (body.kind === "place") return body.label || "Location";
  return "Journal entry";
}

export function Quotation({
  db,
  reply: { message, revision },
  follow,
}: {
  db: Journal;
  reply: JournalReply;
  follow?: (head: Head) => void;
}) {
  const id = useId();
  const [result, show] = useState<{
    message: string;
    revision: string;
    source: Awaited<ReturnType<Journal["quotation"]>>;
  }>();
  useEffect(() => {
    let ticket = 0;
    const read = async () => {
      const current = ++ticket;
      const source = await db.quotation({ message, revision }).catch(() => undefined);
      if (ticket === current) show({ message, revision, source });
    };
    // A target can arrive after its reply. Only that message can change
    // the destination or make the quoted revision available on this device.
    const stop = db.subscribe(({ messages }) => {
      if (messages.includes(message)) void read();
    });
    void read();
    return () => {
      ticket++;
      stop();
    };
  }, [db, message, revision]);
  const ready = result?.message === message && result.revision === revision;
  const source = ready ? result.source : undefined;
  const fallback = ready ? "Original unavailable on this device" : "\u00a0";
  const line = (
    <span id={id} aria-busy={!ready} {...stylex.props(s.line)}>
      {source ? excerpt(label(source.event.body)) : fallback}
    </span>
  );
  if (!follow) return line;
  return (
    <button
      type="button"
      aria-label="Go to original entry"
      aria-describedby={id}
      disabled={!source}
      {...stylex.props(s.quote)}
      onClick={() => source && follow(source.head)}
    >
      {line}
    </button>
  );
}
