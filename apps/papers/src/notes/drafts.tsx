import { useEffect, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { usePapers } from "../context";
import { IconButton } from "../ui";
import type { Note } from "../model";
import { subscribeChanges } from "@zsh-eng/local-sync/indexed";

import type { DraftImage } from "./attachments";

export type Draft = {
  images?: DraftImage[];
  selection?: { anchor: number; head: number };
  id: string;
  noteId: string;
  paperId: string;
  revision: string;
  creating: boolean;
  preview: string;
  savedAt: number;
  state: Uint8Array;
  notebook?: { folder?: string };
};
export type Target = { id: string; creating: boolean; draft?: Draft; notebook?: Draft["notebook"] };
export function Drafts({
  paperId,
  write,
  notes,
}: {
  paperId?: string;
  write: (note?: Note, draft?: Draft) => void;
  notes: Note[];
}) {
  const { library, run, data } = usePapers();
  const [drafts, set] = useState<Draft[]>([]);
  useEffect(() => {
    let latest = 0;
    function read() {
      const ticket = ++latest;
      const table = library.raw.table<Draft>("noteDrafts");
      void run(
        (paperId ? table.byIndex("paperId", paperId) : table.toArray()).then((rows) => {
          if (ticket === latest) set(rows.sort((a, b) => b.savedAt - a.savedAt));
        }),
      );
    }
    read();
    const stop = subscribeChanges(library.name, (names) => {
      if (names.includes("noteDrafts")) read();
    });
    return () => {
      latest++;
      stop();
    };
  }, [library, run, paperId]);
  return drafts.map((draft) => {
    const original = notes.find((n) => n.id === draft.noteId);
    return (
      <div key={draft.id} className="recovered-draft">
        <button className="jump" onClick={() => write(original, draft)}>
          <span className="note-label">
            <RotateCcw />{" "}
            {original || draft.creating ? "Resume local draft" : "Recover as new note"}
          </span>
          <span className="clipped">
            {!paperId &&
              (data.papers.find((p) => p.id === draft.paperId)?.title ?? "New note") + " · "}
            {draft.preview}
          </span>
        </button>
        <IconButton
          label="Discard local draft"
          onClick={() => {
            if (window.confirm("Discard this local draft? The saved note will be kept."))
              void run(
                library.raw.transaction("rw", { name: "noteDrafts" }, async (tx) => {
                  const drafts = tx.table<Draft>("noteDrafts");
                  if ((await drafts.get(draft.id))?.revision !== draft.revision)
                    throw Error("This draft changed in another tab.");
                  await drafts.delete(draft.id);
                }),
                "Draft discarded",
              );
          }}
        >
          <X />
        </IconButton>
      </div>
    );
  });
}
