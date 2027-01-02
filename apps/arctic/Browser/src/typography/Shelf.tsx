import { useHideTabs, useSwipeHome } from "./mobileNavigation";
import { ArcticMark } from "./ArcticMark";
import {
  ArchiveBox,
  FinishedSeal,
  QueueAdd,
  QueueRemove,
  Ribbon,
  SavedBook,
  StoppedSeal,
} from "./MenuArt";
import { NotesPanel } from "../Passages";
import { ArticleNotes } from "./ArticleNotes";
import { copyLink } from "./ArticleLinks";
import { ShelfLink } from "./ShelfLink";
import type { LiftMenuItem } from "@workbench/elements/lift-menu";
import { typing, usePaletteCommands } from "../Palette";
import { canonicalURL, useReservedPictures } from "../links";
import { RestoreIsland } from "../RestoreIsland";
import { addLink, ShelfPaste } from "../AddLink";
import { ShelfArt, ContinueStrip, ShelfFavicon } from "./ShelfArt";
import { useQueueDrag } from "./useQueueDrag";
import { groupHighlights } from "../groupHighlights";
import type { Annotation } from "../annotations";
import { ShelfHighlights } from "./ShelfHighlights";
import { listMotion } from "../motion";
import { SwipeRow } from "../Swipe";
import type { Session } from "../sync/session";
import { moveQueued, setOutcome, type ShelfRecord } from "../shelfSync";
import { reportError } from "../state";
import type { useStudyHighlights } from "./useStudyHighlights";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Link2,
  ArchiveRestore,
  ArrowUpRight,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Bookmark,
  BookOpen,
  Newspaper,
  Inbox,
  GripVertical,
  ListPlus,
  ListOrdered,
  Play,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { minutes, type Article } from "../articles";
import { useAboveKeyboard } from "../surface";
import {
  orderedPassages,
  SearchPassages,
  useAnnotationSearch,
} from "./SearchPassages";
import { PREVIEWS, useQuery, useShelfSearch } from "./useShelfSearch";
import { PassageSheet } from "@workbench/elements/passage-sheet";
import "@workbench/elements/passage-sheet.css";
import { shouldWaitForMore, type SearchHit } from "@workbench/search";
import { Excerpt, MatchCase, type Jump } from "./ArticleFind";
import { capturePlace, type Position } from "../place";
import { StudyReader, useStudyPreferences, type Sample } from "./Study";
import { ShelfHistory } from "./ShelfHistory";
import { SettingsFrame, ShelfSettings } from "./ShelfSettings";
import {
  ReadingMenu,
  EndChoices,
  ViewPicker,
  views,
  initialDecision,
  loadDecisions,
  type Decision,
  type Outcome,
  type View,
} from "./ReadingDecisions";
import "./shelf.css";
import "./find.css";

const PAGE_SIZE = 28;

export type Entry = Sample & {
  image?: string;
  favicon?: string;
  words: number;
  subtitle?: string;
  tags: string[];
  place?: Position;
};
type Item = Entry &
  Decision & { site: string; remaining: number; progress: number };

function shelfDetail(article: Item, fetching: boolean, copiesReady?: boolean) {
  let detail;
  if (article.status !== "saved") {
    detail =
      article.status === "archived" ? "Archived" : views[article.status].title;
  } else if (article.words) {
    detail = article.remaining + " min" + (article.progress ? " left" : "");
  } else if (fetching) {
    detail = "Fetching…";
  } else if (copiesReady) {
    detail = "No text";
  } else {
    return null;
  }
  return (
    <>
      <span>·</span> <span>{detail}</span>
    </>
  );
}

function loadOrder(key: string, seed: string[]): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(ids) && ids.every((id) => typeof id === "string"))
      return ids;
  } catch {
    /* Local storage may be unavailable. */
  }
  return seed;
}

function loadPlaces(key: string, articles: Entry[], offline: boolean) {
  const places: Record<string, Position> = {};
  for (const a of articles) {
    try {
      const value = JSON.parse(
        (offline ? localStorage : sessionStorage).getItem(key + a.id) ?? "null",
      );
      if (
        value &&
        typeof value.anchor === "string" &&
        Number.isSafeInteger(value.savedAt) &&
        Number.isInteger(value.index) &&
        Number.isFinite(value.fraction) &&
        Number.isFinite(value.progress) &&
        value.progress >= 0 &&
        value.progress <= 1
      )
        places[a.id] = value;
    } catch {
      /* Ignore an unreadable bookmark. */
    }
  }
  return places;
}

function describe(
  entry: Entry,
  decision: Decision = initialDecision,
  local?: Position,
): Item {
  const place =
    local && local.savedAt > (entry.place?.savedAt ?? 0) ? local : entry.place;
  const progress = place && place.progress > 0.02 ? place.progress : 0;
  return {
    ...entry,
    ...decision,
    place,
    progress,
    site: new URL(entry.url).hostname.replace(/^www\./, ""),
    remaining: minutes(entry.words * (1 - progress)),
  };
}

function Queue({
  items,
  open,
  arrange,
  menu,
  remove,
}: {
  items: Item[];
  open: (id: string) => void;
  arrange: (from: number, to: number) => void;
  menu: (item: Item) => LiftMenuItem[];
  remove: (item: Item) => void;
}) {
  const drag = useQueueDrag(
    items.map((item) => item.id),
    arrange,
  );
  const [editing, edit] = useState<string>();
  const total = items.reduce((n, a) => n + a.remaining, 0);
  return (
    <aside className="shelf-queue" aria-label="Reading queue">
      <div className="shelf-heading">
        <h2>Up next</h2>
        {items.length > 0 && (
          <>
            <span>{total} min</span>
            <button
              className="shelf-icon"
              aria-label="Start queue"
              title="Start queue"
              onClick={() => open(items[0]!.id)}
            >
              <Play size={14} fill="currentColor" />
            </button>
          </>
        )}
      </div>
      {!items.length && (
        <p>
          Use <ListPlus size={17} aria-label="Add to queue" /> beside a saved
          article to read it next.
        </p>
      )}
      <ol ref={drag.list}>
        {items.map((item, i) => (
          <li
            key={item.id}
            data-return-id={item.id}
            data-tools={editing === item.id || undefined}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) edit(undefined);
            }}
          >
            <SwipeRow queued onQueue={() => remove(item)}>
              <button
                type="button"
                className="shelf-handle"
                aria-label={"Reorder " + item.title}
                aria-expanded={editing === item.id}
                title="Drag to reorder or tap for controls"
                onPointerDown={(e) => drag.start(e, i)}
                onClick={(e) => {
                  if (!e.detail || !drag.suppress.current)
                    edit(editing === item.id ? undefined : item.id);
                }}
              >
                <span>{String(i + 1).padStart(2, "0")}</span>
                <GripVertical size={16} />
              </button>
              <ShelfLink
                label={item.title}
                items={() => menu(item)}
                onClick={() => open(item.id)}
                onKeyDown={(e) => {
                  if (
                    e.altKey &&
                    (e.key === "ArrowUp" || e.key === "ArrowDown")
                  ) {
                    e.preventDefault();
                    arrange(i, i + (e.key === "ArrowUp" ? -1 : 1));
                  }
                }}
              >
                <strong>{item.title}</strong>
                <small>
                  {item.remaining} min{item.progress ? " left" : ""}
                </small>
              </ShelfLink>
              <div className="shelf-tools">
                <button
                  disabled={!i}
                  aria-label={"Move up " + item.title}
                  title="Move up"
                  onClick={() => arrange(i, i - 1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  disabled={i === items.length - 1}
                  aria-label={"Move down " + item.title}
                  title="Move down"
                  onClick={() => arrange(i, i + 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  aria-label={"Remove " + item.title}
                  title="Remove from queue"
                  onClick={() => remove(item)}
                >
                  <X size={15} />
                </button>
              </div>
            </SwipeRow>
          </li>
        ))}
      </ol>
    </aside>
  );
}

export function Shelf({
  magazines,
  articles,
  annotations,
  sources = articles,
  read,
  scope,
  seed = [],
  account,
  current,
  passage,
  navigate,
}: {
  magazines?: { open: () => void; view: React.ReactNode };
  articles: Entry[];
  annotations: Annotation[];
  sources?: Sample[];
  read: (id: string) => Promise<string>;
  scope: string;
  seed?: string[];
  account?: {
    session: Session;
    library: Article[];
    folder?: "kept" | "archived";
    query?: string;
    topic?: string;
    linksReady: boolean;
    clearBookmark?: (keepFolder: boolean) => void;
    restoring: boolean;
    copiesReady: boolean;
    archive: (id: string) => void;
    remove: (id: string) => void;
    pending?: string;
    tag?: string;
    find?: { query: string; sensitive: boolean };
    findOnShelf?: (query: string, sensitive: boolean) => void;
    section?: {
      title: "History" | "Reading time" | "Article text";
      content: React.ReactNode;
      back: () => void;
      backLabel: string;
    };
    returnToArticle?: () => void;
    reader?: {
      article: Article;
      missing?: React.ReactNode;
      opening: (body: string) => React.ReactNode;
      details: React.ReactNode;
      keys: (step: (by: 1 | -1) => boolean) => React.ReactNode;
      save?: () => void;
      remove: () => void;
      back?: () => void;
      home?: () => void;
      next?: Article;
      step?: () => void;
      search?: (tag: string) => void;
      decide?: (status: Outcome, advance?: boolean) => void;
    };
    notebook: boolean;
    showNotebook: (show: boolean) => void;
    ids: string[];
    decisions: Record<string, Decision>;
    records: Map<string, ShelfRecord>;
    tracking: (
      resume: Position | undefined,
      finding: boolean,
    ) => React.ReactNode;
    marks: ReturnType<typeof useStudyHighlights>;
    favourite: (id: string, kept: boolean) => Promise<void>;
  };
  current: string;
  passage?: string;
  navigate: (
    id: string,
    replace?: boolean,
    passage?: string,
    notebook?: boolean,
  ) => void;
}) {
  const preferences = useStudyPreferences();
  const { prefs } = preferences;
  const dark =
    prefs.mode === "Dark" ||
    (prefs.mode === "Auto" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  usePaletteCommands([
    {
      id: "theme",
      label: dark ? "Light mode" : "Dark mode",
      run: () => preferences.change({ mode: dark ? "Light" : "Dark" }),
    },
  ]);
  const inSettings = current === "settings" || !!account?.section;
  const gear = useRef<HTMLButtonElement>(null);
  const mobileGear = useRef<HTMLButtonElement>(null);
  const [origin, setOrigin] = useState<"library" | "article">();
  const [parked, park] = useState<{
    id: string;
    status: Outcome;
    place?: Position;
    passage?: string;
  }>();
  const key = "arctic:shelf:v1:" + scope;
  const placeKey = key + ":place:";
  const [localIds, setIds] = useState(() =>
    account ? [] : loadOrder(key, seed),
  );
  const ids = account?.ids ?? localIds;
  const [places, setPlaces] = useState<Record<string, Position>>(() =>
    account ? {} : loadPlaces(placeKey, articles, scope === "offline"),
  );
  const decisionKey = key + ":decisions";
  const [localDecisions, setDecisions] = useState<Record<string, Decision>>(
    () => (account ? {} : loadDecisions(decisionKey)),
  );
  const decisions = account?.decisions ?? localDecisions;
  const [folded, fold] = useState<Set<string>>(() => new Set());
  const [selected, setView] = useState<View>(
    account?.folder ?? (account?.tag ? "all" : "saved"),
  );
  const [full, setFull] = useState(!!account?.find);
  const [previews, setPreviews] = useState(() => new Map<string, number>());
  // The browser history entry owns the notebook. The offline study has no router.
  const view = full
    ? "all"
    : account?.notebook
      ? "highlights"
      : account && selected === "highlights"
        ? "saved"
        : selected;
  const priorView = useRef<View>(account?.folder ?? "saved");
  const [searching, setSearching] = useState(
    !!(account?.tag || account?.topic || account?.find || account?.query),
  );
  const [filters, filter] = useState<string[]>(
    account?.topic ? [account.topic] : account?.tag ? [account.tag] : [],
  );
  const [expanded, setExpanded] = useState(false);
  const [undo, offerUndo] = useState<{
    id: string;
    status: Outcome;
    index: number;
    message: string;
    record?: ShelfRecord;
    queueOnly?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => offerUndo(null), 7000);
    return () => clearTimeout(timer);
  }, [undo]);
  const {
    draft,
    query,
    edit: search,
    submit,
  } = useQuery(account?.find?.query ?? account?.query);
  const [sensitive, matchCase] = useState(!!account?.find?.sensitive);
  const [jump, setJump] = useState<{ id: string; match: Jump }>();
  const searchBar = useRef<HTMLDivElement>(null);

  const [cursor, selectResult] = useState(-1);
  // Keep a broad query as cheap to paint as a narrow one. The shelf stays
  // mounted while reading, so Back can restore a row beyond the first page.
  const [limit, setLimit] = useState(PAGE_SIZE);
  const more = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) setLimit((n) => n + PAGE_SIZE);
        },
        { rootMargin: "500px" },
      );
      observer.observe(button);
      return () => observer.disconnect();
    },
    [setLimit],
  );
  const queued = useRef(false);
  const lookup = useRef<Position | null>(null);
  const [queueOnly, showQueue] = useState(false);
  // Widening the window brings the inbox and its controls back beside the queue.
  useLayoutEffect(() => {
    if (!queueOnly) return;
    const split = matchMedia("(min-width: 810px)");
    const reset = () => {
      if (split.matches) showQueue(false);
    };
    reset();
    split.addEventListener("change", reset);
    return () => split.removeEventListener("change", reset);
  }, [queueOnly]);
  const [notice, announce] = useState("");
  const [temporary, setTemporary] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const focusOnReturn = useRef(!!account?.find);
  const listY = useRef(0);
  const queueY = useRef(0);
  const restoreUndo = useRef(false);
  const returnToQueue = useRef(false);
  const returnRow = useRef<{ id: string; top: number } | null>(null);
  function rememberList(skip?: string) {
    listY.current = scrollY;
    returnToQueue.current = queueOnly;
    const rail = document.querySelector(".shelf-queue");
    queueY.current = rail?.scrollTop ?? 0;
    // A recent read may move into Continue reading while we're away.
    // Anchor a surviving row, not the article that's about to move.
    const previous = returnRow.current?.id;
    returnRow.current = null;
    if (!scrollY || highlights) return;
    const root = queueOnly ? rail : document.querySelector(".shelf-main");
    const rows = root?.querySelectorAll<HTMLElement>(
      queueOnly ? "[data-return-id]" : ".shelf-row[data-return-id]",
    );
    if (!rows) return;
    // Prefer the row immediately above a selection to rows near the
    // section break, which can move in and out of Continue reading.
    const preferred = restoreUndo.current ? previous : skip;
    for (const row of rows) {
      if (
        !restoreUndo.current &&
        row.dataset.returnId === preferred &&
        returnRow.current
      )
        break;
      const box = row.getBoundingClientRect();
      if (row.dataset.returnId === skip || box.bottom <= 0 || !box.height)
        continue;
      if (box.top >= innerHeight) break;
      returnRow.current = { id: row.dataset.returnId!, top: box.top };
      if (restoreUndo.current ? row.dataset.returnId === preferred : !skip)
        break;
    }
  }
  const entries = articles.map((a) =>
    describe(a, decisions[a.id], places[a.id]),
  );
  const byId = new Map(entries.map((a) => [a.id, a]));
  const queue = Array.from(new Set(ids))
    .flatMap((id) => byId.get(id) ?? [])
    .filter((a) => a.status === "saved");
  const active = byId.get(current);
  const browsing = !active && !inSettings && !magazines?.view;
  useAboveKeyboard(searchBar, browsing);
  useLayoutEffect(() => {
    if (
      browsing &&
      !account?.restoring &&
      entries.length &&
      !performance.getEntriesByName("arctic:cards").length
    )
      performance.mark("arctic:cards");
  }, [browsing, account?.restoring, entries.length]);
  const readerKey =
    active && JSON.stringify([active.id, account?.reader?.article.copy?.file]);
  const previewing = useSwipeHome(
    account?.pending ? undefined : readerKey,
    account?.reader?.home ?? inbox,
  );
  // An open desktop rail or phone queue can stay visible while another
  // device edits it. Leave background tabs and the reader on normal sync.
  const session = account?.session;
  useEffect(() => {
    if (!session || !browsing) return;
    const wide = matchMedia("(min-width: 810px)");
    const refresh = () => {
      if (!document.hidden && (queueOnly || wide.matches)) session.syncSoon(0);
    };
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [browsing, queueOnly, session]);
  const needle = query.trim().toLowerCase();
  const [peek, showPeek] = useState<{
    id: string;
    keyboard: boolean;
    hit: SearchHit;
    revision?: string;
    session?: Session;
    annotation?: string;
    query: string;
    sensitive: boolean;
    partial?: boolean;
  }>();
  const body = useShelfSearch(
    session,
    account?.library,
    full ? query : "",
    sensitive,
    previews,
  );
  const notes = useAnnotationSearch(
    annotations,
    articles,
    full ? query : "",
    sensitive,
    previews,
  );
  const hash = needle.startsWith("#");
  const foldTag = (tag: string) => (sensitive ? tag : tag.toLowerCase());
  const tagQuery = foldTag(hash ? query.slice(1).trim() : query);
  const totals = {
    saved: 0,
    finished: 0,
    dnf: 0,
    archived: 0,
    kept: 0,
    highlights: annotations.length,
    all: entries.length,
  };
  for (const a of entries) {
    totals[a.status]++;
    if (a.kept) totals.kept++;
  }
  // Finished and DNF are subsets of Archive, also on the native clients.
  totals.archived += totals.finished + totals.dnf;
  const underway = !prefs.resume
    ? []
    : entries
        .filter((a) => a.status === "saved" && a.progress)
        .sort((a, b) => b.place!.savedAt - a.place!.savedAt)
        .slice(0, 3);
  const reading = searching || view !== "saved" ? [] : underway;
  const reserved = useReservedPictures();
  const illustrated = !prefs.compact;
  const carousel = illustrated && reading.some((a) => a.image);
  const previous = parked && byId.get(parked.id);
  const resume =
    previous && previous.status === parked?.status ? parked : undefined;
  const book =
    resume?.id ??
    underway[0]?.id ??
    queue[0]?.id ??
    entries.find((a) => a.status === "saved")?.id;
  const highlights = view === "highlights";
  const groups =
    highlights && (browsing || previewing)
      ? groupHighlights(annotations, sources, needle)
      : [];
  const source = entries.filter((a) => {
    if (view === "all") return true;
    if (view === "kept") return a.kept;
    if (view === "archived") return a.status !== "saved";
    return a.status === view;
  });
  const tagsOf = (a: Item) => (a.tags.length ? a.tags : [""]);
  const tagName = (tag: string) =>
    tag === "Untagged" ? "#Untagged" : tag || "Untagged";
  const matched = full
    ? source
    : source.filter((a) => filters.every((t) => tagsOf(a).includes(t)));
  const counts = new Map<string, number>();
  if (searching && !full)
    for (const a of matched)
      for (const tag of new Set(tagsOf(a))) {
        if (!filters.includes(tag) && foldTag(tagName(tag)).includes(tagQuery))
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
  const topics = [...counts].sort(([a, n], [b, m]) =>
    !a ? 1 : !b ? -1 : n === m ? a.localeCompare(b) : m - n,
  );
  // The shelf uses substring search over titles, sites, bylines and tags.
  const words = Array.from(
    (sensitive ? query : needle).matchAll(/"([^"]*)"?|“([^”]*)”?|[^\s"“]+/gu),
    (m) => m[1] ?? m[2] ?? m[0],
  );
  const saved = matched.filter(
    (a) =>
      !reading.includes(a) &&
      (full
        ? body.result?.groups.has(a.id) || notes.has(a.id)
        : hash
          ? tagsOf(a).some((t) => foldTag(tagName(t)).includes(tagQuery))
          : words.every((term) =>
              [
                a.title,
                a.site,
                a.byline,
                a.subtitle,
                ...tagsOf(a).map(tagName),
              ].some(
                (value) =>
                  value &&
                  (sensitive ? value : value.toLowerCase()).includes(term),
              ),
            )),
  );
  const score = (item: Item) =>
    Math.max(
      body.result?.groups.get(item.id)?.score ?? 0,
      notes.get(item.id)?.score ?? 0,
    );
  if (full) saved.sort((a, b) => score(b) - score(a));
  const preview = peek ? byId.get(peek.id) : undefined;
  const mark = peek?.annotation
    ? annotations.find((a) => a.id === peek.annotation?.replace(/^note:/, ""))
    : undefined;
  if (
    peek &&
    (!preview ||
      !full ||
      !browsing ||
      peek.session !== session ||
      peek.query !== query ||
      peek.sensitive !== sensitive ||
      (peek.annotation && !mark) ||
      account?.library.find((a) => a.id === peek.id)?.copy?.file !==
        peek.revision)
  )
    showPeek(undefined);
  function openResult(id: string, keyboard = false, hit?: SearchHit) {
    if (body.pending) return;
    const group = body.result?.groups.get(id);
    const first = hit ?? orderedPassages(group, notes.get(id)).visible[0];
    if (!full || !first) {
      open(id);
      return;
    }
    const annotation = /^[hn]/.test(first.passageId)
      ? first.passageId.slice(1)
      : undefined;
    const revision = account?.library.find((a) => a.id === id)?.copy?.file;
    if (!annotation && revision !== group?.revision) return;
    if (!keyboard) field.current?.blur();
    showPeek({
      id,
      keyboard,
      session,
      hit: first,
      revision,
      annotation,
      query,
      sensitive,
      partial: body.result?.partial,
    });
  }
  useEffect(() => {
    if (!queued.current || body.pending || !browsing) return;
    if (!saved.length && body.result?.indexing) return;
    queued.current = false;
    if (saved.length) openResult(saved[0]!.id, true);
  });
  function changeQuery(text: string) {
    selectResult(-1);
    queued.current = false;
    search(text);
    if (!shouldWaitForMore(text)) {
      if (previews.size) setPreviews(new Map());
      setLimit(PAGE_SIZE);
      if (scrollY) window.scrollTo(0, 0);
    }
  }
  const link =
    account?.linksReady &&
    searching &&
    !highlights &&
    !full &&
    canonicalURL(draft);
  function saveLink() {
    if (!link || !account) return;
    void addLink(account.session, draft, () => {
      clearSearch(true);
      setView("saved");
      window.scrollTo(0, 0);
    }).catch(reportError);
  }
  function startSearch() {
    if (!searching) priorView.current = view;
    if (!searching && view === "saved") setView("all");
    setSearching(true);
    showQueue(false);
  }
  function switchScope(inside: boolean) {
    // Switching scope explicitly submits even a held one-letter draft.
    // From the reader carry over the live Find field, not the old shelf query.
    const find = !browsing && document.querySelector(".article-find");
    if (find) {
      submit(find.querySelector("input")?.value);
      matchCase(!!find.querySelector('.match-case[aria-pressed="true"]'));
    } else submit();
    startSearch();
    setFull(inside);
    selectResult(-1);
    queued.current = false;
    setLimit(PAGE_SIZE);
    setPreviews(new Map());
    listY.current = 0;
    returnRow.current = null;
    if (browsing) {
      field.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }
  function clearSearch(saving = false) {
    account?.clearBookmark?.(!saving);
    setFull(false);
    setPreviews(new Map());
    setSearching(false);
    matchCase(false);
    selectResult(-1);
    queued.current = false;
    filter([]);
    search("");
    setExpanded(false);
    setView(priorView.current);
    field.current?.blur();
  }
  function pickTag(t: string) {
    filter(
      filters.includes(t) ? filters.filter((v) => v !== t) : [...filters, t],
    );
    if (tagQuery && foldTag(tagName(t)).includes(tagQuery)) search("");
    setExpanded(false);
  }
  // Independent writes: a queue edit cannot roll back progress in another tab.
  function persist(storageKey: string, value: unknown, sessionOnly = false) {
    try {
      (sessionOnly ? sessionStorage : localStorage).setItem(
        storageKey,
        JSON.stringify(value),
      );
    } catch {
      setTemporary(true);
    }
  }
  function currentIds() {
    return account || temporary ? ids : loadOrder(key, ids);
  }
  function order(updated: string[], moved: string) {
    if (account) {
      void moveQueued(account.session, moved, updated).catch(reportError);
      return;
    }
    setIds(updated);
    persist(key, updated);
  }
  function toggle(item: Item, swiped = false) {
    const latest = currentIds();
    const removing = latest.includes(item.id);
    if (!swiped && undo?.id === item.id) offerUndo(null);
    if (swiped || removing)
      offerUndo({
        id: item.id,
        status: item.status,
        index: latest.indexOf(item.id),
        queueOnly: true,
        message: removing ? "Removed from queue" : "Added to queue",
      });
    order(
      removing ? latest.filter((id) => id !== item.id) : [...latest, item.id],
      item.id,
    );
    announce(
      item.title + (removing ? " removed from queue" : " added to queue"),
    );
  }
  function arrange(from: number, to: number) {
    if (from === to || to < 0 || to >= queue.length) return;
    const item = queue[from]!;
    const latest = currentIds();
    if (!latest.includes(item.id)) return;
    const next = latest.filter((id) => id !== item.id);
    const target = next.indexOf(queue[to]!.id);
    if (target < 0) return;
    const index = from < to ? target + 1 : target;
    next.splice(index, 0, item.id);
    order(next, item.id);
    announce(item.title + " moved to position " + (index + 1));
  }
  function change(id: string, update: Partial<Decision>) {
    if (account) {
      if (update.kept !== undefined)
        void account.favourite(id, update.kept).catch(reportError);
      return;
    }
    const previous = temporary ? decisions : loadDecisions(decisionKey);
    const changed = {
      ...previous,
      [id]: { ...(previous[id] ?? initialDecision), ...update },
    };
    setDecisions(changed);
    persist(decisionKey, changed);
  }
  async function decide(a: Item, status: Outcome, advance = false) {
    const latest = currentIds();
    const index = latest.indexOf(a.id);
    const remaining = latest.filter((id) => id !== a.id);
    if (account) {
      try {
        await setOutcome(account.session, a.id, status);
      } catch (error) {
        reportError(error);
        return;
      }
    } else {
      change(a.id, { status });
      if (index >= 0) order(remaining, a.id);
    }
    offerUndo({
      id: a.id,
      status: a.status,
      record: account?.records.get(a.id),
      index,
      message:
        status === "saved"
          ? "Returned to Inbox"
          : status === "archived"
            ? "Archived"
            : views[status].title,
    });
    if (parked?.id === a.id) park(undefined);
    if (!active) return;
    const next = advance ? remaining.find((id) => byId.has(id)) : undefined;

    navigate(next ?? "");
  }
  const feedback = undo && (
    <div role="status" className="shelf-feedback">
      <span>
        {undo.message}
        {decisions[undo.id]?.kept ? " · Favourite" : ""}
      </span>
      <button
        onClick={() => {
          if (undo.queueOnly) {
            const next = currentIds().filter((id) => id !== undo.id);
            if (undo.index >= 0) next.splice(undo.index, 0, undo.id);
            order(next, undo.id);
            offerUndo(null);
            return;
          }
          if (browsing) {
            restoreUndo.current = true;
            rememberList(undo.id);
          }
          if (account) {
            void listMotion(async () => {
              await setOutcome(
                account.session,
                undo.id,
                undo.status,
                undo.record,
              );
              offerUndo(null);
            }).catch(reportError);
            return;
          }
          change(undo.id, { status: undo.status });
          const restored = currentIds();
          if (undo.index >= 0 && !restored.includes(undo.id)) {
            const next = [...restored];
            next.splice(undo.index, 0, undo.id);
            order(next, undo.id);
          }
          offerUndo(null);
        }}
      >
        Undo
      </button>
    </div>
  );
  function open(id: string, passage?: string, result?: Jump) {
    setJump(result ? { id, match: result } : undefined);
    offerUndo(null);
    if (browsing) rememberList(id);
    if (id !== "settings") park(undefined);
    navigate(id, false, passage);
  }
  // The tab can also hold an opening page, a finished piece or a quote
  // lookup. None of those should create a new synced checkpoint.
  function suspend() {
    if (!active) return;
    park({
      id: active.id,
      status: active.status,
      passage,
      place:
        lookup.current ??
        (document.querySelector(".study-sheet .prose")
          ? capturePlace()
          : undefined),
    });
  }
  function inbox() {
    if (browsing) return;
    suspend();
    navigate("");
  }
  function article() {
    if (account?.returnToArticle) return account.returnToArticle();
    if (active || !book) return;
    if (browsing) rememberList();
    if (!resume) {
      const target = byId.get(book)!;
      park({
        id: book,
        status: target.status,
        place: target.progress ? target.place : undefined,
      });
    }
    navigate(book, false, resume?.passage);
  }
  function settings() {
    if (account?.section) return navigate("settings");
    if (inSettings) return;
    suspend();
    setOrigin(active ? "article" : "library");
    open("settings");
  }
  function restoreList(underlay?: HTMLElement) {
    const anchor = returnRow.current;
    const container = underlay ?? document;
    const rail = container.querySelector(".shelf-queue");
    if (rail) rail.scrollTop = queueY.current;
    const row =
      anchor &&
      (returnToQueue.current
        ? rail
        : container.querySelector(".shelf-main")
      )?.querySelector<HTMLElement>(
        (returnToQueue.current ? "" : ".shelf-row") +
          '[data-return-id="' +
          CSS.escape(anchor.id) +
          '"]',
      );
    // The preview scales from its top edge. Restore in layout coordinates.
    const scale = underlay
      ? underlay.getBoundingClientRect().width / underlay.clientWidth
      : 1;
    (underlay ?? window).scrollTo(
      0,
      row?.offsetHeight && anchor
        ? (underlay?.scrollTop ?? scrollY) +
            row.getBoundingClientRect().top / scale -
            anchor.top
        : listY.current,
    );
  }
  useLayoutEffect(() => {
    if (!undo && restoreUndo.current) {
      restoreUndo.current = false;
      if (browsing) restoreList();
    }
  }, [undo, browsing]);
  useLayoutEffect(() => {
    if (!browsing) return;
    restoreList();
    if (focusOnReturn.current) {
      focusOnReturn.current = false;
      field.current?.focus({ preventScroll: true });
      field.current?.select();
    } else if (origin === "library") {
      const target = gear.current?.offsetWidth ? gear : mobileGear;
      target.current?.focus({ preventScroll: true });
    }
  }, [browsing, origin]);
  // A restored row is the starting point, not a downward gesture.
  const hideTabs = useHideTabs(browsing && !searching);
  useEffect(() => {
    if (!inSettings) setOrigin(undefined);
  }, [inSettings]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open],.passage-peek")) return;
      if (
        account &&
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        if (account.findOnShelf) {
          const input = document.querySelector<HTMLInputElement>(
            ".article-find input",
          );
          account.findOnShelf(
            input?.value ?? "",
            !!document.querySelector(
              '.article-find .match-case[aria-pressed="true"]',
            ),
          );
          return;
        }
        focusOnReturn.current = !browsing;
        switchScope(true);
        inbox();
        if (browsing) field.current?.select();
        return;
      }
      if (!browsing) return;
      if (e.key === "," && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        settings();
        return;
      }
      if (
        ((e.key === "/" && !e.metaKey && !e.ctrlKey) ||
          ((e.ctrlKey || e.metaKey) && e.key === "f")) &&
        !e.altKey &&
        !typing(e)
      ) {
        e.preventDefault();
        field.current?.focus();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  // Slide the selected tab across the strip. Keep vertical gestures native
  // and wait for release before leaving the reader or saving its position.
  const slide = useRef<{
    pointer: number;
    x: number;
    y: number;
    width: number;
    start: number;
  } | null>(null);
  const consumed = useRef(false);
  const radius = magazines ? 1.5 : 1;
  const tabs = (
    <nav
      className="shelf-tabs"
      data-editions={!!magazines || undefined}
      data-hidden={hideTabs || undefined}
      aria-label="Reading shelf"
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        consumed.current = false;
        const tab = (e.target as Element).closest("button[aria-current]");
        if (!tab) return;
        tab.setPointerCapture(e.pointerId);
        const { left, width } = tab.getBoundingClientRect();
        const middle = e.currentTarget.getBoundingClientRect().width / 2;
        slide.current = {
          pointer: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          width,
          start:
            Math.round((left + width / 2 - middle) / width + radius) - radius,
        };
      }}
      onPointerMove={(e) => {
        const d = slide.current;
        if (!d || d.pointer !== e.pointerId) return;
        const dx = e.clientX - d.x;
        if (!consumed.current && Math.abs(dx) < 7) return;
        consumed.current = true;
        const t = d.start + dx / d.width;
        const spill = t - Math.max(-radius, Math.min(radius, t));
        e.currentTarget.style.setProperty(
          "--slide",
          (t - spill * 0.86) * d.width + "px",
        );
        e.currentTarget.toggleAttribute("data-sliding", true);
      }}
      onPointerUp={(e) => {
        const d = slide.current;
        if (!d || d.pointer !== e.pointerId) return;
        slide.current = null;
        const nav = e.currentTarget;
        nav.style.removeProperty("--slide");
        nav.removeAttribute("data-sliding");
        if (!consumed.current || Math.abs(e.clientY - d.y) > 64) return;
        const index = Math.min(
          2 * radius,
          Math.max(
            0,
            radius + d.start + Math.round((e.clientX - d.x) / d.width),
          ),
        );
        nav.querySelectorAll("button")[index]?.click();
      }}
      onLostPointerCapture={(e) => {
        if (slide.current?.pointer !== e.pointerId) return;
        slide.current = null;
        e.currentTarget.style.removeProperty("--slide");
        e.currentTarget.removeAttribute("data-sliding");
      }}
      onClickCapture={(e) => {
        if (e.detail && consumed.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      data-page={
        magazines?.view
          ? "magazines"
          : active
            ? "article"
            : inSettings
              ? "settings"
              : "inbox"
      }
    >
      <button
        aria-label="Inbox"
        aria-current={browsing ? "page" : undefined}
        onClick={inbox}
      >
        <Inbox />
      </button>
      <button
        aria-label="Article"
        title={
          account?.returnToArticle
            ? "Back to article"
            : (active?.title ?? (book && byId.get(book)?.title))
        }
        aria-current={active ? "page" : undefined}
        disabled={!active && !book && !account?.returnToArticle}
        onClick={article}
      >
        <BookOpen />
      </button>
      {magazines && (
        <button
          aria-label="Magazines"
          aria-current={magazines.view ? "page" : undefined}
          onClick={magazines.open}
        >
          <Newspaper />
        </button>
      )}
      <button
        ref={mobileGear}
        aria-label="Settings"
        aria-current={inSettings ? "page" : undefined}
        onClick={settings}
      >
        <Settings />
      </button>
    </nav>
  );
  if (magazines?.view)
    return (
      <>
        {tabs}
        {magazines.view}
      </>
    );
  if (account?.section)
    return (
      <>
        {tabs}
        {account.section.title === "History" ? (
          <ShelfHistory
            articles={account.library}
            records={account.records}
            prefs={prefs}
            back={account.section.back}
          />
        ) : (
          <SettingsFrame
            preferences={preferences}
            title={account.section.title}
            back={account.section.back}
            backLabel={account.section.backLabel}
          >
            {account.section.content}
          </SettingsFrame>
        )}
      </>
    );
  if (inSettings)
    return (
      <>
        {tabs}
        <ShelfSettings
          connected={!!account}
          preferences={preferences}
          backLabel={
            origin === "article" || account?.returnToArticle
              ? "Back to article"
              : "Back to library"
          }
          back={() => {
            if (account?.returnToArticle) account.returnToArticle();
            else if (origin) history.back();
            else navigate("", true);
          }}
        />
      </>
    );
  // Keep the tabs mounted across routes and promote the preview in place.
  // The inner scroller restores the list independently of its fixed search bar.
  let readerView: React.ReactNode;
  function stack(shelf?: React.ReactNode) {
    return (
      <>
        {tabs}
        {readerView}
        {shelf && (
          <div
            className={readerView ? "shelf-underlay" : "shelf-page"}
            inert={!!readerView}
          >
            <div
              className="shelf-scroll"
              ref={(el) => {
                if (el && readerView) restoreList(el);
              }}
            >
              {shelf}
            </div>
          </div>
        )}
      </>
    );
  }
  if (active) {
    if (account?.pending)
      return (
        <p className="quiet-page" role="status">
          {account.pending}
        </p>
      );
    const reader = account?.reader;
    const next = reader?.step
      ? reader.next
      : queue.find((a) => a.id !== active.id);
    // Another reader (or browser Back after scrolling further) may have
    // advanced the synced checkpoint while this tab was parked.
    const held = resume?.id === active.id ? resume.place : undefined;
    const start =
      held && active.place && active.place.savedAt > held.savedAt
        ? active.place
        : held;
    const actions = {
      status: active.status,
      kept: active.kept,
      toggleFavourite: () => change(active.id, { kept: !active.kept }),
      setOutcome: (status: Outcome, advance?: boolean) =>
        reader?.decide
          ? reader.decide(status, advance)
          : decide(active, status, advance),
    };
    readerView = (
      <>
        {reader?.keys((by) => {
          const list = searching ? saved : source;
          const index = list.indexOf(active);
          const target = index < 0 ? undefined : list[index + by];
          if (!target) return false;
          navigate(target.id, true);
          return true;
        })}
        <StudyReader
          preferences={preferences}
          scope={scope}
          key={readerKey}
          articles={[active]}
          read={read}
          library={{
            back: reader?.back ?? inbox,
            missing: reader?.missing,
            opening: reader?.opening,
            feature: minutes(active.words) >= 10 && active.title.length <= 90,
            resume: start,
            place: active.status === "finished" ? undefined : active.place,
            marks: account?.marks,
            passage,
            // Only an explicit Finish ends a read.
            lookup,
            jump:
              !passage && jump?.id === active.id && !start
                ? jump.match
                : undefined,
            tracking: (finding) =>
              account?.tracking(
                start ??
                  (!passage &&
                  active.status !== "finished" &&
                  active.progress >= 0.98
                    ? active.place
                    : undefined),
                finding,
              ),
            save: account
              ? undefined
              : (place) => {
                  setPlaces((previous) => ({
                    ...previous,
                    [active.id]: place,
                  }));
                  persist(placeKey + active.id, place, scope !== "offline");
                },
            actions: (highlights, reveal) => (
              <>
                {reader?.article.copy && (
                  <NotesPanel article={reader.article} onReveal={reveal} />
                )}
                <ReadingMenu
                  details={reader?.details}
                  save={reader?.save}
                  remove={reader?.remove}
                  article={active}
                  queuePosition={queue.indexOf(active) + 1}
                  refreshQueue={() => session?.syncSoon(0)}
                  toggleQueue={() => toggle(active)}
                  highlights={highlights}
                  reveal={reveal}
                  actions={actions}
                  tags={active.tags}
                  search={
                    reader?.search ??
                    ((tag) => {
                      if (!searching) priorView.current = view;
                      setFull(false);
                      setView("all");
                      setSearching(true);
                      showQueue(false);
                      filter([tag]);
                      search("");
                      listY.current = 0;
                      returnRow.current = null;
                      navigate("", false, undefined, false);
                    })
                  }
                />
              </>
            ),
            after: (
              <>
                {account && (
                  <ArticleNotes
                    url={active.url}
                    notes={annotations.filter(
                      (a) => a.articleURL === active.url && !a.quote && a.note,
                    )}
                    marks={account.marks}
                    jump={
                      passage?.startsWith("note:") && !start
                        ? passage.slice(5)
                        : undefined
                    }
                  />
                )}
                {reader?.save ? (
                  <footer className="reading-choices">
                    <button onClick={reader.save}>Save to library</button>
                  </footer>
                ) : (
                  <EndChoices
                    actions={actions}
                    next={next?.title}
                    go={reader?.step ?? (() => navigate(next?.id ?? ""))}
                  />
                )}
              </>
            ),
          }}
        />
        {feedback}
      </>
    );
    if (!previewing) return stack();
  }
  function menu(item: Item): LiftMenuItem[] {
    const queued = queue.includes(item);
    const actions: LiftMenuItem[] = [];
    const decideFromList = (status: Outcome) => () =>
      void listMotion(() => decide(item, status)).catch(reportError);
    if (item.status === "saved")
      actions.push({
        label: queued ? "Remove from queue" : "Add to queue",
        icon: queued ? QueueRemove : QueueAdd,
        onSelect: () => toggle(item, true),
      });
    actions.push(
      {
        label: item.kept ? "Remove from Favourites" : "Favourite",
        icon: Ribbon,
        onSelect: () => change(item.id, { kept: !item.kept }),
      },
      { type: "separator" },
    );
    if (item.status !== "saved")
      actions.push({
        label: "Move to Inbox",
        icon: SavedBook,
        when: "leaving",
        onSelect: decideFromList("saved"),
      });
    else
      actions.push({
        label: "Archive",
        icon: ArchiveBox,
        when: "leaving",
        onSelect: account
          ? () => {
              offerUndo(null);
              account.archive(item.id);
            }
          : decideFromList("archived"),
      });
    if (item.status !== "dnf")
      actions.push({
        label: "Didn’t finish",
        icon: StoppedSeal,
        when: "leaving",
        onSelect: decideFromList("dnf"),
      });
    if (item.status !== "finished")
      actions.push({
        label: "Mark as finished",
        icon: FinishedSeal,
        when: "leaving",
        onSelect: decideFromList("finished"),
      });
    actions.push(
      { type: "separator" },
      {
        label: "Copy link",
        icon: Link2,
        onSelect: () => void copyLink(item.url),
      },
      {
        label: "Open original",
        icon: ArrowUpRight,
        onSelect: () => window.open(item.url, "_blank", "noopener,noreferrer"),
      },
    );
    if (account)
      actions.push(
        { type: "separator" },
        {
          label: "Remove from library",
          icon: Trash2,
          destructive: true,
          when: "leaving",
          onSelect: () => {
            offerUndo(null);
            account.remove(item.id);
          },
        },
      );
    return actions;
  }
  const add = (item: Item) => {
    if (item.status !== "saved")
      return (
        <button
          className="shelf-icon"
          title="Move to Inbox"
          aria-label={"Move to Inbox: " + item.title}
          onClick={() => decide(item, "saved")}
        >
          <ArchiveRestore size={18} />
        </button>
      );
    const place = queue.indexOf(item) + 1;
    const added = place > 0;
    return (
      <button
        className="shelf-icon"
        aria-label={
          (added ? "Remove from queue: " : "Add to queue: ") + item.title
        }
        title={added ? "Queue position " + place + " · Remove" : "Add to queue"}
        aria-pressed={added}
        onClick={() => toggle(item)}
      >
        {added ? (
          <span className="queue-place" aria-hidden="true">
            {String(place).padStart(2, "0")}
          </span>
        ) : (
          <ListPlus size={18} />
        )}
      </button>
    );
  };
  const shelfView = (
    <>
      {preview && peek && (
        <PassageSheet<SearchHit>
          title={preview.title}
          subtitle={() =>
            peek.annotation
              ? peek.hit.passageId.startsWith("n")
                ? "Note"
                : "Highlight"
              : preview.site
          }
          initial={peek.hit}
          annotation={
            peek.hit.passageId.startsWith("n") ? mark?.note : undefined
          }
          load={async (hit) =>
            peek.revision && (!peek.annotation || mark?.quote)
              ? body.preview({
                  documentId: peek.id,
                  revision: peek.revision,
                  query: peek.query,
                  caseSensitive: peek.sensitive,
                  partial: peek.partial,
                  passageId: hit.passageId,
                  anchor: mark?.quote
                    ? {
                        text: mark.quote.exact,
                        prefix: mark.quote.prefix,
                        suffix: mark.quote.suffix,
                      }
                    : undefined,
                })
              : undefined
          }
          fallback={(hit) => (
            <>
              {mark?.quote && hit.passageId.startsWith("n") && (
                <span className="peek-note">{mark.quote.exact}</span>
              )}
              <Excerpt
                hit={
                  mark
                    ? {
                        ...hit,
                        snippet: hit.passageId.startsWith("n")
                          ? mark.note
                          : (mark.quote?.exact ?? hit.snippet),
                        snippetStart: 0,
                      }
                    : hit
                }
              />
            </>
          )}
          openLabel="Open article"
          onOpen={(hit) => {
            showPeek(undefined);
            open(
              peek.id,
              peek.annotation,
              peek.annotation
                ? undefined
                : {
                    keyboard: peek.keyboard,
                    query: peek.query,
                    sensitive: peek.sensitive,
                    hit,
                    partial: peek.partial,
                  },
            );
          }}
          onDismiss={() => showPeek(undefined)}
        />
      )}
      <main
        className="shelf-study"
        data-palette={prefs.palette}
        data-colour={prefs.mode}
        data-compact={prefs.compact || undefined}
        data-search={searching || undefined}
        data-queue={queueOnly || undefined}
      >
        <header>
          <h1>
            {account ? (
              <RestoreIsland count={account.library.length}>
                <ArcticMark />
              </RestoreIsland>
            ) : (
              <ArcticMark />
            )}
            Arctic
          </h1>
          {magazines && (
            <button className="magazines-desktop" onClick={magazines.open}>
              <Newspaper size={17} /> Magazines
            </button>
          )}
          <div className="shelf-find" ref={searchBar}>
            <label>
              <Search size={16} />
              <input
                ref={field}
                type="search"
                aria-label={
                  full
                    ? "Search inside articles"
                    : highlights
                      ? "Search highlights and notes"
                      : "Search articles"
                }
                placeholder={
                  full
                    ? "Inside articles"
                    : highlights
                      ? "Search highlights and notes"
                      : searching
                        ? "Titles, sites, tags"
                        : "Search"
                }
                value={draft}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="search"
                onFocus={startSearch}
                onChange={(e) => {
                  changeQuery(e.target.value);
                  showQueue(false);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") {
                    e.preventDefault();
                    if (full) switchScope(false);
                    else clearSearch();
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    if (link && /^https?:\/\//i.test(draft.trim())) saveLink();
                    else if (query !== draft.trim()) submit();
                    else if (matchMedia("(pointer: coarse)").matches)
                      field.current?.blur();
                    else if (!highlights && query) {
                      if (body.pending) queued.current = true;
                      else if (saved.length)
                        openResult(saved[cursor]?.id ?? saved[0]!.id, true);
                    }
                  } else if (
                    !highlights &&
                    !body.pending &&
                    saved.length &&
                    (e.key === "ArrowDown" || e.key === "ArrowUp")
                  ) {
                    e.preventDefault();
                    const next =
                      cursor < 0
                        ? e.key === "ArrowDown"
                          ? 0
                          : saved.length - 1
                        : (cursor +
                            (e.key === "ArrowDown" ? 1 : -1) +
                            saved.length) %
                          saved.length;
                    selectResult(next);
                    if (next >= limit) setLimit(next + PAGE_SIZE);
                    requestAnimationFrame(() =>
                      document
                        .querySelectorAll(".shelf-row")
                        [next]?.scrollIntoView({ block: "nearest" }),
                    );
                  }
                }}
              />
              {!searching && <kbd>/</kbd>}
              {searching && !highlights && (
                <MatchCase
                  active={sensitive}
                  toggle={() => {
                    setPreviews(new Map());
                    matchCase(!sensitive);
                    queued.current = false;
                    selectResult(-1);
                  }}
                />
              )}
              {draft && (
                <button
                  className="find-clear"
                  type="button"
                  aria-label="Clear search"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    changeQuery("");
                    field.current?.focus({ preventScroll: true });
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </label>
            {link && (
              <button className="search-scope" onClick={saveLink}>
                Save link
              </button>
            )}
            {account && searching && !link && (
              <button
                type="button"
                className="search-scope"
                aria-keyshortcuts={
                  full ? "Escape" : "Meta+Shift+F Control+Shift+F"
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => switchScope(!full)}
              >
                {full ? <ArrowLeft size={15} /> : <BookOpen size={15} />}
                {full
                  ? account.notebook
                    ? "Search highlights and notes"
                    : "Search titles, sites and tags"
                  : "Search inside all articles"}
              </button>
            )}
            {account && !searching && !queueOnly && view === "saved" && (
              <ShelfPaste
                ready={account.linksReady}
                onShow={() => {
                  offerUndo(null);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              />
            )}
            {searching && (
              <button className="search-close" onClick={() => clearSearch()}>
                Done
              </button>
            )}
          </div>
          <button
            className="shelf-switch"
            aria-pressed={queueOnly}
            onClick={() => {
              if (!queueOnly) account?.session.syncSoon(0);
              showQueue(!queueOnly);
              window.scrollTo(0, 0);
            }}
          >
            <ListOrdered size={17} />
            {queueOnly ? "Library" : "Queue " + queue.length}
          </button>
          <button
            ref={gear}
            className="shelf-icon shelf-gear"
            aria-label="Settings"
            title="Settings"
            aria-keyshortcuts="Meta+, Control+,"
            onClick={settings}
          >
            <Settings size={18} strokeWidth={1.7} />
          </button>
        </header>
        {feedback}
        <span className="visually-hidden" role="status">
          {notice}
        </span>
        {temporary && (
          <p>
            Storage unavailable. Changes last until you close or refresh this
            page.
          </p>
        )}
        {account?.restoring ? (
          <div className="shelf-restoring" aria-busy="true" />
        ) : (
          <div className="shelf-grid">
            <div className="shelf-main">
              {!!reading.length && (
                <ContinueStrip carousel={carousel} items={reading}>
                  {reading.map((a) => (
                    <SwipeRow
                      key={a.id}
                      id={a.id}
                      queued={queue.includes(a)}
                      disabled={
                        a.status !== "saved" || (carousel && reading.length > 1)
                      }
                      onQueue={() => toggle(a, true)}
                      onArchive={() =>
                        listMotion(() => decide(a, "archived")).catch(
                          reportError,
                        )
                      }
                    >
                      <div
                        className="shelf-current"
                        data-copy={!!a.words || undefined}
                      >
                        <ShelfLink
                          label={a.title}
                          items={() => menu(a)}
                          className="shelf-resume shelf-link"
                          onClick={() => open(a.id)}
                        >
                          {carousel && <ShelfArt src={a.image} large />}
                          <strong>{a.title}</strong>
                          {(!carousel || !a.image) &&
                            prefs.excerpts &&
                            a.place?.anchor && (
                              <span className="shelf-excerpt">
                                {a.place.anchor}
                              </span>
                            )}
                          <small
                            className={carousel ? "visually-hidden" : undefined}
                          >
                            <span
                              className="shelf-indicator"
                              style={{
                                background:
                                  "conic-gradient(currentColor " +
                                  a.progress * 360 +
                                  "deg, var(--shelf-track) 0)",
                              }}
                            />
                            {a.progress >= 0.98 ? (
                              "Almost done"
                            ) : (
                              <>
                                {Math.round(a.progress * 100)}% <span>·</span>{" "}
                                {a.remaining} min left
                              </>
                            )}{" "}
                            <span>·</span>{" "}
                            <span className="shelf-site">{a.site}</span>{" "}
                            <ArrowRight size={15} />
                          </small>
                        </ShelfLink>
                        {add(a)}
                      </div>
                    </SwipeRow>
                  ))}
                </ContinueStrip>
              )}
              <section aria-label={views[view].title}>
                <div className="shelf-heading">
                  <h2>
                    {full ? (
                      "Inside all articles"
                    ) : (
                      <ViewPicker
                        view={view}
                        totals={totals}
                        select={(value) => {
                          if (highlights !== (value === "highlights")) {
                            filter([]);
                            search("");
                            account?.showNotebook(value === "highlights");
                            priorView.current = value;
                            setSearching(false);
                            field.current?.blur();
                          }
                          if (value !== "highlights")
                            account?.clearBookmark?.(false);
                          setView(value);
                          setExpanded(false);
                        }}
                      />
                    )}
                  </h2>
                  <span>
                    {highlights
                      ? groups.reduce((sum, g) => sum + g.items.length, 0)
                      : view === "saved" && !searching
                        ? totals.saved
                        : saved.length}
                  </span>
                </div>
                {highlights && (
                  <ShelfHighlights
                    groups={groups}
                    closed={folded}
                    collapse={fold}
                    read={read}
                    searching={!!needle}
                    open={open}
                  />
                )}
                {!highlights && searching && !full && (
                  <div
                    className="search-topics"
                    role="group"
                    aria-label="Filter by tag"
                  >
                    {filters.map((t) => (
                      <button
                        key={t}
                        aria-pressed="true"
                        aria-label={tagName(t)}
                        onClick={() => pickTag(t)}
                      >
                        {tagName(t)}
                        <X size={13} />
                      </button>
                    ))}
                    {topics
                      .slice(0, expanded ? undefined : 10)
                      .map(([t, n]) => (
                        <button
                          key={t}
                          aria-pressed="false"
                          aria-label={tagName(t)}
                          onClick={() => pickTag(t)}
                        >
                          {tagName(t)}
                          <span>{n}</span>
                        </button>
                      ))}
                    {topics.length > 10 && (
                      <button
                        className="topic-more"
                        onClick={() => setExpanded(!expanded)}
                      >
                        {expanded
                          ? "Less"
                          : "+" + (topics.length - 10) + " more"}
                      </button>
                    )}
                  </div>
                )}
                {!highlights &&
                  (body.failed ||
                    body.result?.indexing ||
                    body.result?.partial) && (
                    <div className="find-status" role="status">
                      {body.failed
                        ? "Article text unavailable"
                        : body.result?.indexing
                          ? "Indexing saved text…"
                          : "Partial matches"}
                    </div>
                  )}
                {saved.slice(0, limit).map((a, i) => {
                  const prose = body.result?.groups.get(a.id);
                  return (
                    <SwipeRow
                      key={a.id}
                      id={a.id}
                      queued={queue.includes(a)}
                      disabled={a.status !== "saved"}
                      onQueue={() => toggle(a, true)}
                      onArchive={() =>
                        listMotion(() => decide(a, "archived")).catch(
                          reportError,
                        )
                      }
                    >
                      <div
                        className="shelf-row"
                        inert={body.pending}
                        data-cursor={cursor === i || undefined}
                        data-illustrated={illustrated || undefined}
                        data-fetching={
                          (reserved.has(a.id) && !a.words) || undefined
                        }
                        data-return-id={a.id}
                        data-copy={!!a.words || undefined}
                      >
                        <ShelfLink
                          label={a.title}
                          items={() => menu(a)}
                          onClick={(event) =>
                            openResult(a.id, event.detail === 0)
                          }
                        >
                          {illustrated && (a.image || reserved.has(a.id)) && (
                            <ShelfArt
                              src={a.image}
                              pending={reserved.has(a.id)}
                            />
                          )}
                          <strong>{a.title}</strong>
                          <small>
                            {a.kept && (
                              <Bookmark
                                aria-label="Favourite"
                                size={13}
                                fill="currentColor"
                              />
                            )}
                            {illustrated &&
                              (a.favicon || reserved.has(a.id)) && (
                                <ShelfFavicon
                                  url={a.url}
                                  src={
                                    a.favicon ??
                                    (reserved.get(a.id)?.session ===
                                    account?.session
                                      ? reserved.get(a.id)?.favicon
                                      : undefined)
                                  }
                                  pending={reserved.has(a.id)}
                                />
                              )}
                            <span className="shelf-domain">{a.site}</span>{" "}
                            {shelfDetail(
                              a,
                              reserved.has(a.id),
                              account?.copiesReady,
                            )}
                            {searching &&
                              a.tags.some((t) => !filters.includes(t)) && (
                                <span className="matched-tags">
                                  {a.tags
                                    .filter((tag) => !filters.includes(tag))
                                    .join(" · ")}
                                </span>
                              )}
                          </small>
                        </ShelfLink>
                        {add(a)}
                        {full && (
                          <SearchPassages
                            prose={prose}
                            notes={notes.get(a.id)}
                            limit={previews.get(a.id) ?? PREVIEWS}
                            resize={(n) =>
                              setPreviews((prev) => new Map(prev).set(a.id, n))
                            }
                            jump={(hit, keyboard) =>
                              openResult(a.id, keyboard, hit)
                            }
                          />
                        )}
                      </div>
                    </SwipeRow>
                  );
                })}
                {saved.length > limit && (
                  <button
                    className="search-close"
                    type="button"
                    ref={more}
                    onClick={() => setLimit((n) => n + PAGE_SIZE)}
                  >
                    Show more articles
                  </button>
                )}
                {!highlights &&
                  !saved.length &&
                  !body.pending &&
                  !body.result?.indexing && (
                    <div className="shelf-empty">
                      <p>
                        {full && !query
                          ? "Search saved article text, highlights and notes."
                          : searching
                            ? "No matching articles."
                            : view === "kept"
                              ? "Choose Favourite from an article’s menu to find it here."
                              : view === "saved"
                                ? reading.length
                                  ? "No other articles in your inbox."
                                  : "Your inbox is empty."
                                : view === "archived"
                                  ? "Articles you archive, finish or set aside appear here."
                                  : view === "dnf"
                                    ? "Articles you mark as “Didn’t finish” will appear here."
                                    : "Finished articles will appear here."}
                      </p>
                      {searching && (filters.length > 0 || query) && (
                        <button
                          className="search-close"
                          onClick={() => {
                            account?.clearBookmark?.(true);
                            filter([]);
                            search("");
                            setExpanded(false);
                            field.current?.focus();
                          }}
                        >
                          Clear search
                        </button>
                      )}
                    </div>
                  )}
              </section>
            </div>
            <Queue
              items={queue}
              open={open}
              menu={menu}
              arrange={arrange}
              remove={(item) => toggle(item)}
            />
          </div>
        )}
      </main>
    </>
  );
  return stack(shelfView);
}
