/**
 * What the main column shows, its address, and when a note that was asked for
 * may take it. A note's text and a link's target arrive late: the user can
 * move on before they do, and then they must not change the view. No React or
 * DOM.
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

/** A page of its own, as the sidebar's footer opens it. */
export type PageName = "pulls" | "dashboards" | "usage" | "settings";

const PAGES: readonly PageName[] = ["pulls", "dashboards", "usage", "settings"];

/** What the main column shows: the active thread, or an Obsidian note or a page over it. */
export type MainMode = { kind: "thread" } | NoteMode | { kind: "page"; page: PageName };

/** The window's own address: `/v2`, and `/v2/<page>` while a page shows. */
export const V2_PATH = "/v2";

/** The page that an address names: `/v2/usage`, or `/v2/dashboards/<id>` for a part of one. */
export function pageOfPath(pathname: string): PageName | null {
  const part = pathname.startsWith(`${V2_PATH}/`)
    ? pathname.slice(V2_PATH.length + 1).split("/")[0]
    : "";
  return PAGES.find((page) => page === part) ?? null;
}

/**
 * The window's address for classic Med's address of a page that the window
 * has: `/settings/grafana` is `/v2/settings/grafana`. A classic component in
 * the window opens classic's address (a chart's Connect Grafana), and the
 * window shows its own page there. Undefined for any other address.
 */
export function windowPathOfClassic(pathname: string): string | undefined {
  const part = pathname.split("/")[1];
  return PAGES.some((page) => page === part) ? `${V2_PATH}${pathname}` : undefined;
}

/** The address of a page, or of the window while a thread or a note shows. */
export const pathOfPage = (page: PageName | null) => (page ? `${V2_PATH}/${page}` : V2_PATH);

/** What an address shows when the window opens on it, or when Back or Forward goes to it. */
export function modeOfPath(pathname: string): MainMode {
  const page = pageOfPath(pathname);
  return page ? { kind: "page", page } : { kind: "thread" };
}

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
