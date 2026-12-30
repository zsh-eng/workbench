import { motion } from "@/v2/theme/shared";
import type { DocumentDrafts } from "@/v2/behaviors/document-drafts";
import * as stylex from "@stylexjs/stylex";
import type { MainMode } from "@/v2/app/types";
import { useNoteFile } from "@/v2/app/use-note-file";
import type { NoteRef } from "@/v2/behaviors/main-mode";
import { DocumentView } from "@/v2/primitives/markdown/DocumentView";
import { tokens } from "@/v2/theme/tokens.stylex";

interface NoteViewProps {
  drafts: DocumentDrafts;
  note: Extract<MainMode, { kind: "note" }>;
  /** Opens the note that a wiki link in `from` leads to, if `from` still shows then. */
  onFollowLink: (from: NoteRef, href: string) => Promise<void>;
  onNotice: (message: string | null) => void;
}

/**
 * An Obsidian note in the main column, drawn as a Med document page:
 * contents sidebar, ⌘F find, vault images, [[wikilinks]], and inline footnote
 * comments written back to the note on disk.
 */
export function NoteView({ note, drafts, onFollowLink, onNotice }: NoteViewProps) {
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
        <div {...stylex.props(styles.message, motion.delayed)}>Loading note…</div>
      </div>
    );
  }
  return (
    <div data-slot="note-view" {...stylex.props(styles.frame)}>
      <DocumentView
        key={`${note.vaultId}:${note.path}`}
        markdown={file.text}
        drafts={drafts}
        vaultDocument={file.vaultDocument}
        takesFind
        onChange={file.change}
        onWikiLink={(target) => void onFollowLink(note, target)}
      />
    </div>
  );
}

const styles = stylex.create({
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
