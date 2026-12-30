import { useLayoutEffect, useRef, useMemo, useState } from "react";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Clock3,
  Highlighter,
  LibraryBig,
  PanelLeftClose,
  Plus,
  Search,
  Star,
  X,
} from "lucide-react";
import { sortFolders } from "./model";
import { IconButton } from "./ui";
import { folderPath, usePapers, type Index } from "./context";
import type { SyncStatus } from "@zsh-eng/local-sync";
import type { Route } from "./LibraryView";
export const views = [
  ["library", "Library", LibraryBig],
  ["recent", "Recently read", Clock3],
  ["starred", "Starred", Star],
  ["notes", "Highlights & notes", Highlighter],
  ["archive", "Archive", Archive],
] as const;
export const headings = Object.fromEntries(views.map(([id, label]) => [id, label]));
export function syncLabel(status?: SyncStatus) {
  if (!status) return "On this device";
  if (status.auth.status === "expired") return "Sign in again";
  if (status.connection !== "online") return "Offline";
  if (status.failure) return "Sync needs attention";
  if (status.restoring) return "Restoring library";
  if (status.pending || status.running) return "Syncing";
  return status.lastSyncedAt ? "Synced" : "Connecting";
}
// Keep tree state across keyed shelf changes and temporary drawer closures.
// It belongs to this library window, not a shared or synced preference.
export function useNavigation(view: Route) {
  const [expanded, expand] = useState(new Set<string>());
  const [closed, collapse] = useState(new Set<string>());
  const [open, setOpen] = useState(true);
  // Only explicit expansions persist across routes. A collapse overrides
  // auto-expansion on this path until a different folder is selected.
  const current = view.page === "folder" ? view.id : undefined;
  const [folder, setFolder] = useState(current);
  if (folder !== current) {
    setFolder(current);
    if (current) {
      collapse(new Set());
      setOpen(true);
    }
  }
  const scroll = useRef(0);
  return { expanded, expand, closed, collapse, open, setOpen, scroll };
}
export function Navigation({
  tree,
  view,
  ix,
  search,
  toggle,
  drawer,
  leaving,
  status,
}: {
  view: Route;
  tree: ReturnType<typeof useNavigation>;
  ix: Index;
  search: () => void;
  toggle: () => void;
  drawer: boolean;
  leaving?: boolean;
  status?: SyncStatus;
}) {
  const { data, show } = usePapers();
  const { expanded, expand, closed, collapse, open, setOpen, scroll } = tree;
  const list = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = list.current!;
    nav.scrollTop = scroll.current;
    nav.querySelector<HTMLElement>(".tree-row.chosen")?.scrollIntoView({ block: "nearest" });
    return () => {
      scroll.current = nav.scrollTop;
    };
  }, [scroll]);
  const ordered = useMemo(() => sortFolders(data.folders), [data.folders]);
  const active = new Set<string>();
  let here = view.page === "folder" ? view.id : undefined;
  while (here && !active.has(here)) {
    active.add(here);
    here = ix.folders.get(here)?.parentId;
  }
  const parents = useMemo(() => new Set(data.folders.map((f) => f.parentId)), [data.folders]);
  const visible = new Set<string>();
  const setDrawer = () => {
    if (drawer) toggle();
  };
  return (
    <aside className="sidebar" aria-label="Library navigation" inert={leaving}>
      <div className="brand-row">
        <button
          className="brand"
          onClick={() => {
            setDrawer();
            show({ type: "settings" });
          }}
          title={"Library settings · " + syncLabel(status)}
          aria-label="Library settings"
          aria-haspopup="dialog"
        >
          Papers
          <ChevronDown aria-hidden />
          {(status?.failure || status?.auth.status === "expired") && (
            <span className="sync-alert" role="status" aria-label={syncLabel(status)} />
          )}
        </button>
        {!drawer && (
          <IconButton
            label="Search"
            title={"Search  " + (/Mac|iPad|iPhone/.test(navigator.platform) ? "⌘K" : "Ctrl K")}
            onClick={search}
          >
            <Search />
          </IconButton>
        )}
        <IconButton label={drawer ? "Close navigation" : "Hide sidebar"} onClick={toggle}>
          {drawer ? <X /> : <PanelLeftClose />}
        </IconButton>
      </div>
      <nav ref={list}>
        {views.map(([key, title, Icon]) => (
          <a
            key={key}
            href={"#/" + key}
            className={"nav-line " + (view.page === key ? "chosen" : "")}
            aria-current={view.page === key ? "page" : undefined}
            onClick={setDrawer}
          >
            <Icon />
            {title}
          </a>
        ))}
        <div className="folders-title">
          <button aria-expanded={open} onClick={() => setOpen(!open)}>
            Folders{open ? <ChevronDown /> : <ChevronRight />}
          </button>
          <IconButton
            label="New folder"
            onClick={() => {
              setDrawer();
              show({ type: "folder" });
            }}
          >
            <Plus />
          </IconButton>
        </div>
        {open && !ordered.length && (
          <button
            className="new-folder"
            onClick={() => {
              setDrawer();
              show({ type: "folder" });
            }}
          >
            Create a folder
          </button>
        )}
        {open &&
          ordered.map(({ item: f, depth }) => {
            if (f.parentId && ix.folders.has(f.parentId) && !visible.has(f.parentId)) return null;
            const unfolded = expanded.has(f.id) || (active.has(f.id) && !closed.has(f.id));
            if (unfolded) visible.add(f.id);
            const chosen = view.page === "folder" && view.id === f.id;
            return (
              <div
                key={f.id}
                className={"tree-row " + (chosen ? "chosen" : "")}
                style={{ paddingLeft: Math.min(depth, 6) * 13 }}
              >
                {parents.has(f.id) ? (
                  <button
                    className="branch"
                    aria-label={(unfolded ? "Collapse " : "Expand ") + f.name}
                    aria-expanded={unfolded}
                    onClick={() => {
                      const next = new Set(expanded),
                        hidden = new Set(closed);
                      if (unfolded) {
                        next.delete(f.id);
                        hidden.add(f.id);
                      } else {
                        next.add(f.id);
                        hidden.delete(f.id);
                      }
                      expand(next);
                      collapse(hidden);
                    }}
                  >
                    {unfolded ? <ChevronDown /> : <ChevronRight />}
                  </button>
                ) : (
                  <span className="branch" />
                )}
                <a
                  href={folderPath(f.id)}
                  title={f.name}
                  aria-current={chosen ? "page" : undefined}
                  onClick={setDrawer}
                >
                  <span>{f.name}</span>
                </a>
              </div>
            );
          })}
      </nav>
    </aside>
  );
}
