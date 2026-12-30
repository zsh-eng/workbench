import { createContext, useContext, useMemo } from "react";
import type { Draft } from "./notes/drafts";
import type { Snapshot } from "./library";
import type { Session } from "./sync";
import type { Paper, Folder, Mark, Note, Edition } from "./model";

export type Popup =
  | { type: "write"; draft?: Draft }
  | { type: "paper"; paper: Paper; suggestions?: boolean }
  | { type: "folder"; folder?: Folder; parent?: string }
  | { type: "settings" | "add" | "keys" | "switch" | "commands" }
  | { type: "members"; paper: Paper };
export type Feedback = { text: string; undo?: () => Promise<void> };
export type Action = (task: Promise<unknown>, success?: string | Feedback) => Promise<boolean>;
interface Context {
  session: Session;
  data: Snapshot;
  show: (content: Popup | null) => void;
  flash: (text: string) => void;
  run: Action;
  theme: string;
  changeTheme: (value: "system" | "light" | "dark") => void;
  install?: () => void;
  offline: boolean | null;
  update?: () => void;
}
export const AppContext = createContext<Context | null>(null);
export function usePapers() {
  const c = useContext(AppContext);
  if (!c) throw Error("Papers is not initialized.");
  return { ...c, library: c.session.library };
}
function group<T extends { paperId: string }>(rows: T[]) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const a = map.get(row.paperId) ?? [];
    a.push(row);
    map.set(row.paperId, a);
  }
  return map;
}
export function useIndex() {
  const { data } = usePapers();
  // A reading position or an arriving file should not index all the
  // annotations again. The store preserves unaffected table references.
  const papers = useMemo(() => new Map(data.papers.map((p) => [p.id, p])), [data.papers]);
  const folders = useMemo(() => new Map(data.folders.map((f) => [f.id, f])), [data.folders]);
  const editions = useMemo(() => group(data.editions), [data.editions]);
  const links = useMemo(() => group(data.links), [data.links]);
  const positions = useMemo(() => new Map(data.positions.map((p) => [p.id, p])), [data.positions]);
  const marks = useMemo(() => group(data.marks), [data.marks]);
  const notes = useMemo(() => group(data.notes), [data.notes]);
  return useMemo(
    () => ({ papers, folders, editions, links, positions, marks, notes }),
    [papers, folders, editions, links, positions, marks, notes],
  );
}
export type Index = ReturnType<typeof useIndex>;
export type Marginalia = Mark | Note;
export function primary(list: Edition[] | undefined) {
  return (
    list?.find((e) => e.pdf) ??
    list?.find((e) => e.markdown || e.html || e.selectedVersion) ??
    list?.find((e) => e.text) ??
    list?.[0]
  );
}
export const routeTo = (paper: string, entry?: Marginalia) =>
  "#/paper/" +
  paper +
  (entry ? "?" + ("quote" in entry ? "mark" : "note") + "=" + encodeURIComponent(entry.id) : "");
export const folderPath = (id: string) => "#/folder/" + id;
export function route(hash: string) {
  const [path, query] = hash.replace(/^#\/?/, "").split("?");
  const [page, id] = path.split("/");
  const params = new URLSearchParams(query);
  return {
    page: page || "library",
    id,
    mark: params.get("mark"),
    note: params.get("note"),
    edition: params.get("edition"),
    find: params.get("find")?.slice(0, 500) || null,
  };
}
