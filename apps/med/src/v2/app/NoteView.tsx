import { LoadingText } from "@/v2/primitives/LoadingText";
import { lazy, Suspense, useState } from "react";
import type { DocumentDrafts } from "@/v2/behaviors/document-drafts";
import * as stylex from "@stylexjs/stylex";
import type { MainMode } from "@/v2/app/types";
import { useNoteFile } from "@/v2/app/use-note-file";
import type { NoteRef } from "@/v2/behaviors/main-mode";
import { DocumentView } from "@/v2/primitives/markdown/DocumentView";
import { tokens } from "@/v2/theme/tokens.stylex";

const LiveMarkdown = lazy(() => import("@/web/components/LiveMarkdown"));
interface NoteViewProps {
  drafts: DocumentDrafts;
  close: () => void;
  note: Extract<MainMode, { kind: "note" }>;
  /** Opens the note that a wiki link in `from` leads to, if `from` still shows then. */
  onFollowLink: (from: NoteRef, href: string, syntax?: "wiki" | "markdown") => Promise<void>;
  onNotice: (message: string | null) => void;
}

/**
 * An Obsidian note in the main column, drawn as a Med document page:
 * contents sidebar, ⌘F find, vault images, [[wikilinks]], and inline footnote
 * comments written back to the note on disk.
 */
export function NoteView({ note, drafts, close, onFollowLink, onNotice }: NoteViewProps) {
  const [comments, setComments] = useState(false);
  const file = useNoteFile(note, onNotice);
  if (file.failure !== undefined) {
    return (
      <div data-slot="note-view" {...stylex.props(styles.frame)}>
        <div {...stylex.props(styles.message)}>{file.failure}</div>
      </div>
    );
  }
  if (file.loading || file.text === undefined) {
    return (
      <div data-slot="note-view" {...stylex.props(styles.frame)}>
        <div {...stylex.props(styles.message)}>
          <LoadingText>Loading note…</LoadingText>
        </div>
      </div>
    );
  }
  return (
    <div data-slot="note-view" {...stylex.props(styles.frame)}>
      {!comments && file.file ? (
        <Suspense fallback={null}>
          <LiveMarkdown
            file={file.file}
            close={close}
            write={file.save}
            follow={(target, syntax) => void onFollowLink(note, target, syntax)}
            onComments={() => setComments(true)}
          />
        </Suspense>
      ) : (
        <>
          <button
            type="button"
            {...stylex.props(styles.edit)}
            disabled={file.saving}
            onClick={() => setComments(false)}
          >
            Edit note
          </button>
          <DocumentView
            key={`${note.vaultId}:${note.path}`}
            markdown={file.text}
            drafts={drafts}
            vaultDocument={file.vaultDocument}
            takesFind
            onChange={file.change}
            onWikiLink={(target) => void onFollowLink(note, target)}
          />
        </>
      )}
    </div>
  );
}

const styles = stylex.create({
  edit: {
    alignSelf: "flex-end",
    margin: 8,
    color: tokens.muted,
    fontSize: 13,
    backgroundColor: "transparent",
    borderWidth: 0,
    cursor: "pointer",
  },
  frame: {
    flex: "1",
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  message: {
    paddingTop: 24,
    paddingInline: 36,
    fontSize: 13,
    color: tokens.muted,
  },
});
