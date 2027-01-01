import { reviewAddress } from "@/shared/review-link";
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

/** Only an opaque local identifier goes in a draft's URL. */
export type DraftPage = `new/${string}`;
export function isDraftPage(page: PageName | null): page is DraftPage {
  return page?.startsWith("new/") === true;
}

/** A page of its own in the workspace. */
export type PageName =
  | "new"
  | DraftPage
  | "pulls"
  | "dashboards"
  | "usage"
  | "settings"
  | "sources"
  | "archived";

const PAGES: readonly PageName[] = ["pulls", "dashboards", "usage", "settings", "sources"];

/** What the main column shows: the active thread, or an Obsidian note or a page over it. */
export type MainMode =
  | { kind: "thread" }
  | NoteMode
  | {
      kind: "page";
      page: PageName;
      previous?: NoteMode | { kind: "page"; page: Exclude<PageName, "new" | DraftPage> };
    };

/** A task may interrupt a note or a settings page. Keep just that view while
 * switching drafts, never a growing stack of covered pages. */
export function pageOver(mode: MainMode, page: PageName): MainMode {
  if (mode.kind === "thread" || (page !== "new" && !isDraftPage(page)))
    return { kind: "page", page };
  const previous =
    mode.kind === "note"
      ? mode
      : mode.page === "new" || isDraftPage(mode.page)
        ? mode.previous
        : { kind: "page" as const, page: mode.page };
  return previous ? { kind: "page", page, previous } : { kind: "page", page };
}

/** Legacy prefix still accepted as an alias for the root window. */
export const V2_PATH = "/v2";

/** Strips an optional leading `/v2` alias prefix, returning at least `/`. */
export function stripV2Prefix(pathname: string): string {
  if (pathname === V2_PATH) return "/";
  if (pathname.startsWith(`${V2_PATH}/`)) return pathname.slice(V2_PATH.length) || "/";
  return pathname || "/";
}

/** The page that an address names: `/usage`, `/dashboards/<id>`, or `/v2/usage`. */
export function pageOfPath(pathname: string): PageName | null {
  const clean = stripV2Prefix(pathname);
  const draft = /^\/new\/([a-zA-Z0-9_-]+)\/?$/.exec(clean);
  if (draft) return `new/${draft[1]}`;
  if (clean === "/new" || clean === "/new/") return "new";
  if (isArchivedPath(clean)) return "archived";
  const part = clean.split("/")[1] ?? "";
  return PAGES.find((page) => page === part) ?? null;
}

/** Both saved review links and the original thread addresses work under /v2. */
export function reviewIdOfPath(pathname: string): string | null {
  return reviewAddress(stripV2Prefix(pathname)) ?? null;
}

/** Whether an address asks for the Archived page (`/archived` or `/history`). */
export function isArchivedPath(pathname: string): boolean {
  const clean = stripV2Prefix(pathname);
  return clean === "/archived" || clean === "/history";
}

/**
 * Normalizes a `/v2` or `/v2/*` alias address to its canonical root path.
 * Undefined when the address is already canonical.
 */
export function canonicalWindowPath(pathname: string): string | undefined {
  if (pathname === V2_PATH || pathname.startsWith(`${V2_PATH}/`)) {
    return stripV2Prefix(pathname);
  }
  return undefined;
}

/** The canonical address of a page, or `/` while a thread or a note shows. */
export const pathOfPage = (page: PageName | null) => (page ? `/${page}` : "/");

/** What an address shows when the window opens on it, or when Back or Forward goes to it. */
export function modeOfPath(pathname: string, search = ""): MainMode {
  const vault = /^\/vault\/([a-zA-Z0-9_-]+)\/?$/.exec(pathname);
  if (vault) {
    const path = new URLSearchParams(search).get("file");
    return path
      ? noteRequested({ vaultId: vault[1], vaultName: "Vault", path })
      : { kind: "page", page: "sources" };
  }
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
