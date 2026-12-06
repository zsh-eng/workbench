/**
 * What the main column shows, and when a note that was asked for may take it.
 * A note's text and a link's target arrive late: the user can move on before
 * they do, and then they must not change the view. No React or DOM.
 */

/** An Obsidian note, by its vault and its path in the vault. */
export interface NoteRef {
  readonly vaultId: string;
  readonly vaultName: string;
  readonly path: string;
}

interface NoteMode {
  kind: "note";
  vaultId: string;
  vaultName: string;
  path: string;
  text: string;
  loading?: boolean;
}

/** What the main column shows: the active thread, or an Obsidian note over it. */
export type MainMode = { kind: "thread" } | NoteMode;

const showsNote = (mode: MainMode, note: NoteRef): mode is NoteMode =>
  mode.kind === "note" && mode.vaultId === note.vaultId && mode.path === note.path;

/** The user opens a note: the main column waits for its text. */
export function noteRequested(note: NoteRef): MainMode {
  const { vaultId, vaultName, path } = note;
  return { kind: "note", vaultId, vaultName, path, text: "", loading: true };
}

/** A note's text arrived. It shows only while the main column still waits for that note. */
export function noteLoaded(mode: MainMode, note: NoteRef, text: string): MainMode {
  if (!showsNote(mode, note) || !mode.loading) return mode;
  return { ...mode, text, loading: false };
}

/** A link in the note `from` leads to `to`. It opens only while `from` still shows. */
export function noteLinkFollowed(mode: MainMode, from: NoteRef, to: NoteRef): MainMode {
  return showsNote(mode, from) ? noteRequested(to) : mode;
}
