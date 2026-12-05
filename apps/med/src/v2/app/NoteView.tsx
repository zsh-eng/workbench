import * as stylex from "@stylexjs/stylex";
import type { MainMode } from "@/v2/app/types";
import type { NoteRef } from "@/v2/behaviors/main-mode";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { tokens } from "@/v2/theme/tokens.stylex";

interface NoteViewProps {
  note: Extract<MainMode, { kind: "note" }>;
  /** Opens the note that a wiki link in `from` leads to, if `from` still shows then. */
  onFollowLink: (from: NoteRef, href: string) => Promise<void>;
}

/** An Obsidian note in the main column. A wiki link opens the note that the vault resolves it to. */
export function NoteView({ note, onFollowLink }: NoteViewProps) {
  return (
    <div {...stylex.props(styles.frame)}>
      <main {...stylex.props(styles.main)}>
        <div {...stylex.props(styles.column)}>
          {note.loading ? (
            <div {...stylex.props(styles.loading)}>Loading note…</div>
          ) : (
            <MarkdownSurface
              markdown={note.text}
              onWikiLink={(target) => void onFollowLink(note, target)}
            />
          )}
        </div>
      </main>
    </div>
  );
}

const styles = stylex.create({
  frame: { flex: "1", minHeight: 0, display: "flex", overflow: "hidden" },
  main: {
    flex: "1",
    minWidth: 0,
    overflowY: "auto",
    paddingTop: 24,
    paddingInline: 36,
    paddingBottom: 40,
  },
  column: { maxWidth: 740, marginBlock: 0, marginInline: "auto" },
  loading: { fontSize: 13, color: tokens.muted },
});
