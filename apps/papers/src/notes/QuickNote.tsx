import { useState, useLayoutEffect, useRef } from "react";
import { newRow } from "../model";
import { route, routeTo, usePapers } from "../context";
import { Desk } from "../views";
import type { Draft, Target } from "./drafts";

// The composition is local until the first save. An empty editor has
// no library record, and re-opening a draft keeps the original identity.
export function QuickNote({ draft, close }: { draft?: Draft; close: () => void }) {
  const { data } = usePapers();
  const root = useRef<HTMLDialogElement>(null);
  const [{ paper, target }] = useState(() => {
    const source = route(location.hash);
    const original = draft && data.papers.find((p) => p.id === draft.paperId);
    const note = draft && data.notes.find((n) => n.id === draft.noteId);
    const id = note?.id ?? (draft?.creating ? draft.noteId : crypto.randomUUID());
    const paper = original ?? {
      ...newRow(draft?.paperId ?? id),
      title: "First line becomes the title",
      authors: [],
      tags: [],
    };
    const target: Target = {
      id,
      draft,
      creating: !note,
      notebook: original
        ? undefined
        : (draft?.notebook ?? { folder: source.page === "folder" ? source.id : undefined }),
    };
    return { paper, target };
  });
  useLayoutEffect(() => {
    const el = root.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={root}
      aria-label="Write a note"
      className="quick-note"
      onCancel={(event) => {
        event.preventDefault();
        // Vim owns Escape. The editor also handles Escape in its search panel and menus.
        if (!root.current?.querySelector('[aria-label="Vim mode"][aria-pressed=true]')) {
          root.current
            ?.querySelector<HTMLButtonElement>(
              'button[aria-label="Close note"],button[aria-label="Cancel"]',
            )
            ?.click();
        }
      }}
    >
      <Desk
        target={target}
        paper={paper}
        wide
        finish={(id) => {
          close();
          if (id) location.hash = routeTo(paper.id) + "?note=" + encodeURIComponent(id);
        }}
      />
    </dialog>
  );
}
