import {
  memo,
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useDeferredValue,
  useSyncExternalStore,
} from "react";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  ChevronRight,
  Clock3,
  Ellipsis,
  FilePlus2,
  FolderInput,
  FolderPlus,
  Menu as MenuIcon,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Compose, Grid, Magnifier, Rows, SidebarLeft, Sort } from "@workbench/workspace-icons";
import { PaperTable, useColumns } from "./PaperTable";
import { defaultOrder, orderPapers, sorts, type Field } from "./ordering";
import { Cover } from "./Cover";
import { sidebarKeys, useSidebars } from "./sidebars";
import { Menu, IconButton, SelectMenu, usePreference, useExit, Modal } from "./ui";
import { contentOf, Margins } from "./Marginalia";
import { Navigation, headings, useNavigation } from "./Navigation";
import { folderPath, routeTo, route, usePapers, useIndex } from "./context";
import { dateLabel, descendants, labelFor, type Paper, type Folder } from "./model";
import type { SyncStatus } from "@zsh-eng/local-sync";

import { LibraryPDF } from "./PDFOptions";
import { ArticleSearch } from "./views";
export type Route = ReturnType<typeof route>;
const blankStatus = (): SyncStatus | undefined => undefined;
const idle = () => () => {};
type Actions = Pick<ReturnType<typeof usePapers>, "library" | "run" | "show">;
function PaperActions({ paper: p, actions }: { paper: Paper; actions: Actions }) {
  return (
    <Menu
      label={"Actions for " + p.title}
      trigger={<span className="row-dots" aria-hidden="true" />}
    >
      <PaperOptions paper={p} actions={actions} />
    </Menu>
  );
}
function PaperOptions({ paper: p, actions }: { paper: Paper; actions: Actions }) {
  const { library, run, show } = actions;
  return (
    <>
      <button onClick={() => show({ type: "paper", paper: p })}>
        <Pencil />
        Edit details
      </button>
      <button onClick={() => void run(library.patch("papers", p.id, { starred: !p.starred }))}>
        <Star fill={p.starred ? "currentColor" : "none"} />
        {p.starred ? "Remove star" : "Star"}
      </button>
      <button onClick={() => show({ type: "members", paper: p })}>
        <FolderInput />
        Organize in folders
      </button>
      <hr />
      <LibraryPDF paper={p} />
      <button
        onClick={() =>
          void run(library.patch("papers", p.id, { archived: !p.archived }), {
            text: p.archived ? "Returned to library" : "Moved to archive",
            undo: () => library.patch("papers", p.id, { archived: !!p.archived }),
          })
        }
      >
        {p.archived ? <ArchiveRestore /> : <Archive />}
        {p.archived ? "Restore" : "Archive"}
      </button>
    </>
  );
}
function FolderActions({ folder }: { folder: Folder }) {
  const { library, show, run } = usePapers();
  const [confirm, set] = useState(false);
  const parent = folder.parentId;
  return (
    <>
      <Menu label="Folder options" trigger={<Ellipsis />}>
        <button onClick={() => show({ type: "folder", folder })}>
          <Pencil />
          Edit folder
        </button>
        <button onClick={() => show({ type: "folder", parent: folder.id })}>
          <FolderPlus />
          New subfolder
        </button>
        <button onClick={() => set(true)}>
          <Trash2 />
          Remove folder
        </button>
      </Menu>
      {confirm && (
        <Modal title={"Remove “" + folder.name + "”?"} close={() => set(false)}>
          <p>The papers will stay in your library. Subfolders will move up one level.</p>
          <div className="actions">
            <button className="secondary" onClick={() => set(false)}>
              Cancel
            </button>
            <button
              className="primary danger"
              onClick={async () => {
                if (await run(library.removeFolder(folder.id))) {
                  set(false);
                  location.hash = parent ? folderPath(parent) : "#/library";
                }
              }}
            >
              Remove folder
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
const Card = memo(function Card({
  p,
  sub,
  action,
}: {
  p: Paper;
  sub: string;
  action: (paper: Paper) => React.ReactNode;
}) {
  return (
    <div className="paper-item">
      <a className="paper-link" href={routeTo(p.id)} title={p.title} aria-label={"Open " + p.title}>
        <Cover paper={p} />
        <div className="caption byline">{sub}</div>
      </a>
      {action(p)}
    </div>
  );
});
function EmptyShelf({ page, search, reset }: { page: string; search: boolean; reset: () => void }) {
  const { data, show } = usePapers();
  if (search)
    return (
      <div className="blank">
        <Magnifier />
        <h2>No matching papers</h2>
        <p>Try a title, author, tag, passage or note.</p>
        <button className="secondary" onClick={reset}>
          Clear search
        </button>
      </div>
    );
  const first = !data.papers.length && page === "library";
  if (first)
    return (
      <div className="welcome">
        <div className="paper-fan" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <h2>A library of your own</h2>
        <p>Drop a PDF here to start reading, or bring your collection in with a Papers file.</p>
        <button className="primary" onClick={() => show({ type: "add" })}>
          <FilePlus2 />
          Add your first paper
        </button>
      </div>
    );
  const [Icon, heading, hint] =
    page === "starred"
      ? ([Star, "No starred papers", "Star a paper to keep it close at hand."] as const)
      : page === "recent"
        ? ([Clock3, "No recent reading", "Open a paper to pick up where you left off."] as const)
        : page === "archive"
          ? ([
              Archive,
              "Your archive is empty",
              "Archived papers keep all their annotations.",
            ] as const)
          : ([
              BookOpen,
              "No papers here yet",
              "Add a paper or organize one from your library.",
            ] as const);
  return (
    <div className="blank">
      <Icon />
      <h2>{heading}</h2>
      <p>{hint}</p>
    </div>
  );
}
export function LibraryView({ view }: { view: Route }) {
  const tree = useNavigation(view);
  return <Shelf key={view.page + ":" + view.id} view={view} tree={tree} />;
}
function Shelf({ view, tree }: { view: Route; tree: ReturnType<typeof useNavigation> }) {
  const {
    session: { sync },
    data,
    library,
    run,
    show,
  } = usePapers();
  const actions = useMemo(() => ({ library, run, show }), [library, run, show]);
  const ix = useIndex();
  const action = useCallback(
    (paper: Paper) => <PaperActions paper={paper} actions={actions} />,
    [actions],
  );
  const status = useSyncExternalStore(sync?.subscribe ?? idle, sync?.getSnapshot ?? blankStatus);
  const [mode, setMode] = usePreference("view", "grid", ["grid", "list"] as const);
  const [sort, setSort] = usePreference(
    view.page === "recent" ? "recent-order" : "sort",
    view.page === "recent" ? "last" : "added",
    sorts.map(([key]) => key),
  );
  const [direction, setDirection] = usePreference(
    view.page === "recent" ? "recent-direction" : "direction",
    defaultOrder(sort),
    ["asc", "desc"] as const,
  );
  function order(next: Field) {
    setDirection(next === sort ? (direction === "asc" ? "desc" : "asc") : defaultOrder(next));
    setSort(next);
  }
  const columns = useColumns(view.page === "recent");
  const [wide, setWide] = usePreference("sidebar", "full", ["full", "none"] as const);
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 800px)").matches);
  const [drawer, openDrawer] = useState(false);
  const drawerVisible = useExit(drawer ? true : null, "(max-width: 800px)");
  const [query, setQuery] = useState("");
  const [searching, setSearch] = useState(false);
  const [scope, setScope] = useState<"library" | "articles">("library");
  const articles = scope === "articles" && searching && view.page !== "notes";
  const deferred = useDeferredValue(query);
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  // Browsers recompute :hover as a long list rolls under a stationary
  // pointer. Don't repaint rows and promote new menu layers mid-scroll.
  const pointed = useRef<Element | null>(null);
  function point(next: Element | null) {
    if (pointed.current === next) return;
    pointed.current?.removeAttribute("data-pointed");
    pointed.current = next;
    next?.setAttribute("data-pointed", "");
  }
  const { page, id } = view;
  const folder = page === "folder" ? ix.folders.get(id) : undefined;
  const title = folder?.name ?? headings[page] ?? "Library";
  const history = page === "notes";
  const collapse = () =>
    phone ? openDrawer((v) => !v) : setWide(wide === "full" ? "none" : "full");
  useSidebars("library", collapse);
  function search() {
    openDrawer(false);
    scroll.current?.scrollTo(0, 0);
    setSearch(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }
  function clear() {
    setQuery("");
    setSearch(false);
    setScope("library");
  }
  useEffect(() => {
    const media = matchMedia("(max-width: 800px)");
    const change = () => {
      setPhone(media.matches);
      openDrawer(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]") || location.hash.startsWith("#/paper/")) return;
      if (e.defaultPrevented || e.isComposing) return;
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.repeat &&
        e.shiftKey &&
        e.key.toLowerCase() === "n" &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault();
        show({ type: "write" });
        return;
      }
      const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Enter"];
      const fromInput = !!input.current && e.target === input.current;
      if (
        keys.includes(e.key) &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        (fromInput ||
          (e.target instanceof Element && e.target.matches(".paper-link, .history-entry")))
      ) {
        const list = Array.from(
          scroll.current?.querySelectorAll<HTMLAnchorElement>(".paper-link, .history-entry") ?? [],
        );
        const current = list.indexOf(e.target as HTMLAnchorElement);
        if (fromInput) {
          if (e.key === "Enter") {
            e.preventDefault();
            list[0]?.click();
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            list[0]?.focus();
          }
          return;
        }
        if (current < 0 || e.key === "Enter") return;
        const grid = list[current].closest(".grid");
        const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1;
        const step =
          e.key === "ArrowDown"
            ? cols
            : e.key === "ArrowUp"
              ? -cols
              : e.key === "ArrowRight"
                ? 1
                : -1;
        e.preventDefault();
        if (current + step < 0) input.current?.focus();
        else list[Math.min(list.length - 1, current + step)]?.focus();
        return;
      }
      if (e.key === "Escape") {
        clear();
        openDrawer(false);
      }
      if (
        (e.key === "k" && (e.metaKey || e.ctrlKey)) ||
        (e.key === "/" && !(e.target instanceof HTMLInputElement))
      ) {
        e.preventDefault();
        search();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [show]);
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [sort, direction, deferred, articles, mode]);
  const groups = useMemo(
    () => (folder ? descendants(data.folders, folder.id) : null),
    [folder, data.folders],
  );
  // Build plain searchable text only when the user first starts searching.
  // Reuse it for subsequent keys and avoid repeated joins of long notes.
  const wordsOf = useMemo(() => {
    const wordsByPaper = new WeakMap<Paper, string>();
    return (p: Paper) => {
      let text = wordsByPaper.get(p);
      if (!text) {
        text = [
          p.title,
          p.shortTitle,
          p.coverTitle,
          ...p.authors,
          p.year,
          p.venue,
          p.abstract,
          p.doi,
          p.url,
          ...p.tags,
          ...(ix.marks.get(p.id)?.map(contentOf) ?? []),
          ...(ix.notes.get(p.id)?.map(contentOf) ?? []),
        ]
          .join(" ")
          .toLocaleLowerCase();
        wordsByPaper.set(p, text);
      }
      return text;
    };
  }, [ix.marks, ix.notes]);
  const result = useMemo(() => {
    if (history) return [];
    const last = (p: Paper) =>
      Math.max(ix.positions.get(p.id)?.updatedAt ?? 0, data.visits.get(p.id) ?? 0);
    const words = deferred.trim().toLocaleLowerCase().split(/\s+/);
    const filtered = data.papers.filter((p) => {
      if (
        !!p.archived !== (page === "archive") ||
        (page === "recent" && !last(p)) ||
        (page === "starred" && !p.starred)
      )
        return false;
      if (groups && !ix.links.get(p.id)?.some((l) => groups.has(l.folderId))) return false;
      if (articles || !deferred.trim()) return true;
      const text = wordsOf(p);
      return words.every((w) => text.includes(w));
    });
    return orderPapers(filtered, sort, direction, ix, data.visits);
  }, [
    wordsOf,
    data.papers,
    data.visits,
    ix,
    deferred,
    sort,
    direction,
    page,
    groups,
    history,
    articles,
  ]);
  const grid = mode === "grid";
  const parent = folder?.parentId && ix.folders.get(folder.parentId);
  return (
    <div className={"shell " + (phone ? "mobile" : "")}>
      {drawerVisible && (
        <button aria-label="Close drawer" className="scrim" inert={!drawer} onClick={collapse} />
      )}
      {(phone ? drawerVisible : wide === "full") && (
        <Navigation
          tree={tree}
          view={view}
          ix={ix}
          search={search}
          toggle={collapse}
          drawer={phone}
          leaving={phone && !drawer}
          status={status}
        />
      )}
      <main
        className="library"
        ref={scroll}
        inert={phone && drawer}
        onPointerMove={(e) => {
          if (e.pointerType !== "touch" && e.target instanceof Element)
            point(e.target.closest(".paper-item"));
        }}
        onPointerLeave={() => point(null)}
        onScroll={() => point(null)}
      >
        <div
          className={
            "shelf" + (history ? " history-shelf" : !grid && !articles ? " table-shelf" : "")
          }
        >
          <header className="lib-head">
            {searching && !history ? (
              <div className="search-field">
                <Magnifier />
                <input
                  ref={input}
                  aria-label="Search library"
                  placeholder={
                    articles
                      ? "Find a phrase in articles"
                      : "Titles, authors, tags, highlights and notes"
                  }
                  maxLength={500}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {!articles && (
                  <span className="matched-count" aria-live="polite">
                    {result.length.toLocaleString()}
                  </span>
                )}
                <SelectMenu
                  label="Search in"
                  options={
                    [
                      ["library", "Library"],
                      ["articles", "Articles"],
                    ] as const
                  }
                  value={scope}
                  onChange={(s) => {
                    setScope(s);
                    input.current?.focus();
                  }}
                />
                <IconButton label="Close search" onClick={clear}>
                  <X />
                </IconButton>
              </div>
            ) : (
              <>
                {(phone || wide === "none") && (
                  <IconButton
                    label="Show sidebar"
                    shortcut={sidebarKeys.primary}
                    onClick={collapse}
                  >
                    {phone ? <MenuIcon /> : <SidebarLeft />}
                  </IconButton>
                )}
                {parent && (
                  <a className="crumb" href={folderPath(parent.id)} title={parent.name}>
                    <span>{parent.name}</span>
                    <ChevronRight />
                  </a>
                )}
                <h1 title={title}>{title}</h1>
                {!history && <span className="total">{result.length.toLocaleString()}</span>}
                {folder && <FolderActions folder={folder} />}
                <div className="lib-tools">
                  {!history && (phone || wide === "none") && (
                    <IconButton label="Search" onClick={search}>
                      <Magnifier />
                    </IconButton>
                  )}
                  {!history && (
                    <>
                      <div className="view-settings">
                        <SelectMenu
                          label="Sort papers"
                          value={sort}
                          options={sorts}
                          onChange={order}
                          trigger={
                            <>
                              <Sort className={direction === "asc" ? "ascending" : ""} />
                              {grid && <span>{sorts.find(([key]) => key === sort)?.[1]}</span>}
                            </>
                          }
                        />
                        {!grid && !articles && columns.menu}
                      </div>
                      <IconButton
                        label={grid ? "List view" : "Grid view"}
                        onClick={() => setMode(grid ? "list" : "grid")}
                        title={grid ? "Show as list" : "Show covers"}
                      >
                        {grid ? <Rows /> : <Grid />}
                      </IconButton>
                    </>
                  )}
                  {!phone && <span className="tool-divider" />}
                  {(!phone || history) && (
                    <IconButton
                      label="New note"
                      title="New note (⇧N)"
                      onClick={() => show({ type: "write" })}
                    >
                      <Compose />
                    </IconButton>
                  )}
                  <button
                    className="secondary add"
                    aria-label="Add papers"
                    onClick={() => show({ type: "add" })}
                  >
                    <Plus />
                    <span>Add</span>
                  </button>
                </div>
              </>
            )}
          </header>
          {history ? (
            <Margins
              ix={ix}
              query={deferred}
              search={
                <div className="search-field">
                  <Magnifier />
                  <input
                    ref={input}
                    aria-label="Search highlights and notes"
                    placeholder={phone ? "Search" : "Search highlights and notes"}
                    maxLength={500}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query ? (
                    <IconButton
                      label="Clear search"
                      onClick={() => {
                        clear();
                        input.current?.focus();
                      }}
                    >
                      <X />
                    </IconButton>
                  ) : (
                    <kbd>/</kbd>
                  )}
                </div>
              }
            />
          ) : articles ? (
            <ArticleSearch query={deferred} papers={result} />
          ) : !result.length ? (
            <EmptyShelf page={page} search={!!query} reset={clear} />
          ) : grid ? (
            <div className="grid">
              {result.map((p) => {
                const pos = ix.positions.get(p.id);
                const at = Math.max(pos?.updatedAt ?? 0, data.visits.get(p.id) ?? 0);
                const sub =
                  page === "recent"
                    ? [pos && (pos.mode === "pdf" ? "Page " + pos.page : "Article"), dateLabel(at)]
                        .filter(Boolean)
                        .join(" · ")
                    : labelFor(p);
                return <Card key={p.id} p={p} action={action} sub={sub} />;
              })}
            </div>
          ) : (
            <PaperTable
              papers={result}
              ix={ix}
              visits={data.visits}
              action={action}
              visible={columns.visible}
              field={sort}
              direction={direction}
              onSort={order}
            />
          )}
        </div>
      </main>
    </div>
  );
}
