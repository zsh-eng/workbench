import { groupHighlights } from "../groupHighlights";
import type { Annotation } from "../annotations";
import { ShelfHighlights } from "./ShelfHighlights";
import { listMotion } from "../motion";
import { SwipeRow } from "../Swipe";
import type { Session } from "../sync/session";
import { moveQueued, setOutcome, type ShelfRecord } from "../shelfSync";
import { reportError } from "../state";
import type { useStudyHighlights } from "./useStudyHighlights";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Bookmark,
  BookOpen,
  Inbox,
  Check,
  GripVertical,
  ListPlus,
  ListOrdered,
  Play,
  Search,
  Settings,
  X,
} from "lucide-react";
import { minutes } from "../articles";
import { capturePlace, type Position } from "../place";
import { StudyReader, useStudyPreferences, type Sample } from "./Study";
import { ShelfSettings } from "./ShelfSettings";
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

export type Entry = Sample & {
  words: number;
  tags: string[];
  place?: Position;
};
type Item = Entry &
  Decision & { site: string; remaining: number; progress: number };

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
  const progress =
    place && place.progress > 0.02 && place.progress < 0.98
      ? place.progress
      : 0;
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
  remove,
}: {
  items: Item[];
  open: (id: string) => void;
  arrange: (from: number, to: number) => void;
  remove: (item: Item) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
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
      <ol>
        {items.map((item, i) => (
          <li
            key={item.id}
            data-dragging={drag === i || undefined}
            data-drop={
              over === i && drag !== null && drag !== i
                ? drag < i
                  ? "after"
                  : "before"
                : undefined
            }
            onDragOver={(e) => {
              if (drag !== null) {
                e.preventDefault();
                setOver(i);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null) arrange(drag, i);
              setDrag(null);
              setOver(null);
            }}
          >
            <span
              className="shelf-handle"
              draggable
              title="Drag to reorder"
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", String(i + 1));
                setDrag(i);
              }}
              onDragEnd={() => {
                setDrag(null);
                setOver(null);
              }}
            >
              <span>{String(i + 1).padStart(2, "0")}</span>
              <GripVertical size={16} />
            </span>
            <button
              className="shelf-link"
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
            </button>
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
          </li>
        ))}
      </ol>
    </aside>
  );
}

export function Shelf({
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
  articles: Entry[];
  annotations: Annotation[];
  sources?: Sample[];
  read: (id: string) => Promise<string>;
  scope: string;
  seed?: string[];
  account?: {
    session: Session;
    pending?: string;
    ids: string[];
    decisions: Record<string, Decision>;
    records: Map<string, ShelfRecord>;
    home: React.ReactNode;
    tracking: (resume?: Position) => React.ReactNode;
    marks: ReturnType<typeof useStudyHighlights>;
    favourite: (id: string, kept: boolean) => Promise<void>;
  };
  current: string;
  passage?: string;
  navigate: (id: string, replace?: boolean, passage?: string) => void;
}) {
  const preferences = useStudyPreferences();
  const { prefs } = preferences;
  const inSettings = current === "settings";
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
  const [view, setView] = useState<View>("saved");
  const priorView = useRef<View>("saved");
  const [searching, setSearching] = useState(false);
  const [filters, filter] = useState<string[]>([]);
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
  const [query, search] = useState("");
  const [queueOnly, showQueue] = useState(false);
  const [notice, announce] = useState("");
  const [temporary, setTemporary] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const listY = useRef(0);
  const entries = articles.map((a) =>
    describe(a, decisions[a.id], places[a.id]),
  );
  const byId = new Map(entries.map((a) => [a.id, a]));
  const queue = Array.from(new Set(ids))
    .flatMap((id) => byId.get(id) ?? [])
    .filter((a) => a.status === "saved");
  const active = byId.get(current);
  const browsing = !active && !inSettings;
  const needle = query.trim().toLowerCase();
  const hash = needle.startsWith("#");
  const tagQuery = hash ? needle.slice(1).trim() : needle;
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
  const underway = !prefs.resume
    ? []
    : entries
        .filter((a) => a.status === "saved" && a.progress)
        .sort((a, b) => b.place!.savedAt - a.place!.savedAt)
        .slice(0, 3);
  const reading = searching || view !== "saved" ? [] : underway;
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
    highlights && browsing ? groupHighlights(annotations, sources, needle) : [];
  const source = entries.filter(
    (a) => view === "all" || (view === "kept" ? a.kept : a.status === view),
  );
  const tagsOf = (a: Item) => (a.tags.length ? a.tags : [""]);
  const tagName = (tag: string) =>
    tag === "Untagged" ? "#Untagged" : tag || "Untagged";
  const matched = source.filter((a) =>
    filters.every((t) => tagsOf(a).includes(t)),
  );
  const counts = new Map<string, number>();
  if (searching)
    for (const a of matched)
      for (const tag of new Set(tagsOf(a))) {
        if (
          !filters.includes(tag) &&
          tagName(tag).toLowerCase().includes(tagQuery)
        )
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
  const topics = [...counts].sort(([a, n], [b, m]) =>
    !a ? 1 : !b ? -1 : n === m ? a.localeCompare(b) : m - n,
  );
  const saved = matched.filter(
    (a) =>
      !reading.includes(a) &&
      ((!hash &&
        [a.title, a.site, a.byline].join(" ").toLowerCase().includes(needle)) ||
        tagsOf(a).some((t) => tagName(t).toLowerCase().includes(tagQuery))),
  );
  function startSearch() {
    if (!searching) priorView.current = view;
    if (!searching && view === "saved") setView("all");
    setSearching(true);
    showQueue(false);
  }
  function clearSearch() {
    setSearching(false);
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
    if (tagQuery && tagName(t).toLowerCase().includes(tagQuery)) search("");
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
    if (swiped)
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
          ? "Returned to Saved"
          : status === "archived"
            ? "Archived"
            : views[status].title,
    });
    if (parked?.id === a.id) park(undefined);
    if (!active) return;
    const next = advance ? remaining.find((id) => byId.has(id)) : undefined;
    if (!next) {
      showQueue(false);
      listY.current = 0;
    }
    navigate(next ?? "");
  }
  const feedback = undo && (
    <div role="status" className="shelf-feedback">
      <span>
        {undo.message}
        {decisions[undo.id]?.kept ? " · Kept" : ""}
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
          if (account) {
            void listMotion(async () => {
              await setOutcome(
                account.session,
                undo.id,
                undo.status,
                undo.record,
              );
              offerUndo(null);
            }, true).catch(reportError);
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
  function open(id: string, passage?: string) {
    offerUndo(null);
    if (browsing) listY.current = scrollY;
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
      place: document.querySelector(".study-sheet .prose")
        ? capturePlace()
        : undefined,
    });
  }
  function inbox() {
    if (browsing) return;
    suspend();
    navigate("");
  }
  function article() {
    if (active || !book) return;
    if (browsing) listY.current = scrollY;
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
    if (inSettings) return;
    suspend();
    setOrigin(active ? "article" : "library");
    open("settings");
  }
  useLayoutEffect(() => {
    if (!browsing) return;
    window.scrollTo(0, listY.current);
    if (origin === "library") {
      const target = gear.current?.offsetWidth ? gear : mobileGear;
      target.current?.focus({ preventScroll: true });
    }
  }, [browsing, origin]);
  useEffect(() => {
    if (!inSettings) setOrigin(undefined);
  }, [inSettings]);
  useEffect(() => {
    if (!browsing) return;
    const shortcut = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "," && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        settings();
        return;
      }
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement !== field.current
      ) {
        e.preventDefault();
        field.current?.focus();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  const tabs = (
    <nav
      className="shelf-tabs"
      aria-label="Reading shelf"
      data-page={active ? "article" : inSettings ? "settings" : "inbox"}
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
        title={active?.title ?? (book && byId.get(book)?.title)}
        aria-current={active ? "page" : undefined}
        disabled={!active && !book}
        onClick={article}
      >
        <BookOpen />
      </button>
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
  if (inSettings)
    return (
      <>
        {tabs}
        <ShelfSettings
          preferences={preferences}
          backLabel={
            origin === "article" ? "Back to article" : "Back to library"
          }
          back={() => {
            if (origin) history.back();
            else navigate("", true);
          }}
        />
      </>
    );
  if (active) {
    if (account?.pending)
      return (
        <p className="quiet-page" role="status">
          {account.pending}
        </p>
      );
    const next = queue.find((a) => a.id !== active.id);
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
      toggleKeep: () => change(active.id, { kept: !active.kept }),
      setOutcome: (status: Outcome, advance?: boolean) =>
        decide(active, status, advance),
    };
    return (
      <>
        {tabs}
        <StudyReader
          preferences={preferences}
          scope={scope}
          key={active.id}
          articles={[active]}
          read={read}
          library={{
            back: inbox,
            resume: start,
            place: active.status === "finished" ? undefined : active.place,
            marks: account?.marks,
            passage,
            tracking: account?.tracking(start),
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
              <ReadingMenu
                highlights={highlights}
                reveal={reveal}
                actions={actions}
                tags={active.tags}
                search={(tag) => {
                  if (!searching) priorView.current = view;
                  setView("all");
                  setSearching(true);
                  showQueue(false);
                  filter([tag]);
                  search("");
                  listY.current = 0;
                  navigate("");
                }}
              />
            ),
            after: (
              <EndChoices
                actions={actions}
                next={next?.title}
                go={() => navigate(next?.id ?? "")}
              />
            ),
          }}
        />
        {feedback}
      </>
    );
  }
  const add = (item: Item) => {
    if (item.status !== "saved")
      return (
        <button className="shelf-restore" onClick={() => decide(item, "saved")}>
          Reopen
        </button>
      );
    const added = queue.includes(item);
    return (
      <button
        className="shelf-icon"
        aria-label={
          (added ? "Remove from queue: " : "Add to queue: ") + item.title
        }
        title={added ? "Remove from queue" : "Add to queue"}
        aria-pressed={added}
        onClick={() => toggle(item)}
      >
        {added ? <Check size={17} /> : <ListPlus size={18} />}
      </button>
    );
  };
  return (
    <>
      {tabs}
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
            {account?.home}
            <svg aria-hidden="true" viewBox="0 0 36 31" width="25" height="22">
              <path
                d="M4 16a14 14 0 1 1 28 0M1 18h34v2H1zm4 5h26v1.7H5zm6 4h14v1.4H11z"
                fill="currentColor"
              />
            </svg>
            Arctic
          </h1>
          <label>
            <Search size={16} />
            <input
              ref={field}
              type="search"
              aria-label={
                highlights
                  ? "Search highlights and notes"
                  : "Search saved articles"
              }
              placeholder={
                highlights ? "Search highlights and notes" : "Search"
              }
              value={query}
              onFocus={startSearch}
              onChange={(e) => {
                search(e.target.value);
                showQueue(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  clearSearch();
                }
              }}
            />
            {!searching && <kbd>/</kbd>}
          </label>
          {searching && (
            <button className="search-close" onClick={clearSearch}>
              Done
            </button>
          )}
          <button
            className="shelf-switch"
            aria-pressed={queueOnly}
            onClick={() => {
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
        <div className="shelf-grid">
          <div className="shelf-main">
            {!!reading.length && (
              <section aria-label="Continue reading">
                <div className="shelf-heading">
                  <h2>Continue reading</h2>
                </div>
                {reading.map((a) => (
                  <SwipeRow
                    key={a.id}
                    id={a.id}
                    queued={queue.includes(a)}
                    disabled={a.status !== "saved"}
                    onQueue={() => toggle(a, true)}
                    onArchive={() =>
                      listMotion(() => decide(a, "archived"), true).catch(
                        reportError,
                      )
                    }
                  >
                    <div className="shelf-current">
                      <button
                        className="shelf-resume shelf-link"
                        onClick={() => open(a.id)}
                      >
                        <strong>{a.title}</strong>
                        {prefs.excerpts && a.place?.anchor && (
                          <span className="shelf-excerpt">
                            {a.place.anchor}
                          </span>
                        )}
                        <small>
                          <span
                            className="shelf-indicator"
                            style={{
                              background:
                                "conic-gradient(currentColor " +
                                a.progress * 360 +
                                "deg, var(--shelf-track) 0)",
                            }}
                          />
                          {Math.round(a.progress * 100)}% <span>·</span>{" "}
                          {a.remaining} min left <span>·</span>{" "}
                          <span className="shelf-site">{a.site}</span>{" "}
                          <ArrowRight size={15} />
                        </small>
                      </button>
                      {add(a)}
                    </div>
                  </SwipeRow>
                ))}
              </section>
            )}
            <section
              aria-label={
                highlights
                  ? "Highlights"
                  : view === "all"
                    ? views.all.title
                    : views[view].title + " articles"
              }
            >
              <div className="shelf-heading">
                <h2>
                  <ViewPicker
                    view={view}
                    totals={totals}
                    select={(value) => {
                      if (highlights !== (value === "highlights")) {
                        filter([]);
                        search("");
                        priorView.current = value;
                        setSearching(false);
                        field.current?.blur();
                      }
                      setView(value);
                      setExpanded(false);
                    }}
                  />
                </h2>
                <span>
                  {highlights
                    ? groups.reduce((sum, g) => sum + g.items.length, 0)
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
              {!highlights && searching && (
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
                  {topics.slice(0, expanded ? undefined : 10).map(([t, n]) => (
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
                      {expanded ? "Less" : "+" + (topics.length - 10) + " more"}
                    </button>
                  )}
                </div>
              )}
              {saved.map((a) => (
                <SwipeRow
                  key={a.id}
                  id={a.id}
                  queued={queue.includes(a)}
                  disabled={a.status !== "saved"}
                  onQueue={() => toggle(a, true)}
                  onArchive={() =>
                    listMotion(() => decide(a, "archived"), true).catch(
                      reportError,
                    )
                  }
                >
                  <div className="shelf-row">
                    <button className="shelf-link" onClick={() => open(a.id)}>
                      <strong>{a.title}</strong>
                      <small>
                        {a.kept && (
                          <Bookmark
                            aria-label="Kept"
                            size={13}
                            fill="currentColor"
                          />
                        )}
                        {a.site} <span>·</span>{" "}
                        {a.status === "saved"
                          ? !a.words
                            ? "Link"
                            : a.remaining + " min" + (a.progress ? " left" : "")
                          : a.status === "archived"
                            ? "Archived"
                            : views[a.status].title}
                        {searching &&
                          a.tags.some((t) => !filters.includes(t)) && (
                            <span className="matched-tags">
                              {a.tags
                                .filter((tag) => !filters.includes(tag))
                                .join(" · ")}
                            </span>
                          )}
                      </small>
                    </button>
                    {add(a)}
                  </div>
                </SwipeRow>
              ))}
              {!highlights && !saved.length && (
                <div className="shelf-empty">
                  <p>
                    {searching
                      ? "No matching articles."
                      : view === "kept"
                        ? "Use Keep in the reader to collect articles here."
                        : view === "saved"
                          ? "No other saved articles."
                          : view === "archived"
                            ? "Archive an article from its ••• menu to set it aside."
                            : view === "dnf"
                              ? "Articles you mark as “Didn’t finish” will appear here."
                              : "Finished articles will appear here."}
                  </p>
                  {searching && (filters.length > 0 || query) && (
                    <button
                      className="search-close"
                      onClick={() => {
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
            arrange={arrange}
            remove={(item) => toggle(item)}
          />
        </div>
      </main>
    </>
  );
}
