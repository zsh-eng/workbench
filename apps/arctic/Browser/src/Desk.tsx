import { ArrowDown, ArrowUp, Maximize2, Minimize2 } from "lucide-react";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLocation, useMatches, useNavigate } from "react-router-dom";
import {
  folders,
  inFolder,
  matches,
  minutes,
  sortFolder,
  type Article,
  type Folder,
} from "./articles";
import { typing, usePaletteCommands, type PaletteCommand } from "./Palette";
import { Rail, RAIL_ICONS } from "./Rail";
import { useArticles } from "./state";
import { useWide } from "./surface";
import { Tip } from "./ui";

/*
 * Reading in a wide window, after Matter for Web: the list stays beside the
 * article, so the next one is a key away. ↑ and ↓ (or K and J) step through
 * it, Return or a double-click on a row is focus, which puts the rail and
 * the list away, and Escape brings them back. Below 1100 px, and on phones,
 * an article is a page of its own as before.
 */

const DESK_QUERY = "(min-width: 1100px)";
const subscribeWidth = (listener: () => void) => {
  const query = matchMedia(DESK_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

/** Whether the window is wide enough for the list beside the article. */
export function useDeskWidth() {
  const wide = useWide();
  const roomy = useSyncExternalStore(
    subscribeWidth,
    () => matchMedia(DESK_QUERY).matches,
    () => true,
  );
  return wide && roomy;
}

interface Desk {
  list: Article[];
  index: number;
  focus: boolean;
  setFocus: (focus: boolean) => void;
  step: (by: 1 | -1) => void;
  /** After the article leaves the list (archived): the one that follows. */
  afterLeave: () => void;
}

const DeskContext = createContext<Desk | null>(null);

/** The reading desk, in a wide window while an article is open. */
export function useDesk() {
  return useContext(DeskContext);
}

/** Where the article was opened from: a folder, its topic and search. */
function useSource() {
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  return useMemo(() => {
    const [path, search = ""] = from.split("?");
    const params = new URLSearchParams(search);
    const folder: Folder =
      folders.find((item) => item.path === path)?.id ?? "saved";
    return {
      from,
      folder,
      topic: params.get("topic"),
      query: params.get("q") ?? "",
    };
  }, [from]);
}

export function ReadingDesk({ children }: { children: ReactNode }) {
  const id = useMatches().find((match) => match.params.id)?.params.id;
  const deskWidth = useDeskWidth();
  const reading = Boolean(id) && deskWidth;
  if (!reading) return <>{children}</>;
  return <DeskFrame id={id!}>{children}</DeskFrame>;
}

function DeskFrame({ id, children }: { id: string; children: ReactNode }) {
  const navigate = useNavigate();
  const articles = useArticles();
  const source = useSource();
  const [focus, setFocus] = useState(false);

  // The list as it was when the article opened keeps an archived one in
  // place until another is opened, so the next is where it was.
  const live = useMemo(
    () =>
      sortFolder(
        articles.filter(
          (article) =>
            inFolder(article, source.folder) &&
            (!source.topic || article.tags.includes(source.topic)) &&
            (!source.query || matches(article, source.query)),
        ),
        source.folder,
      ),
    [articles, source],
  );
  const kept = useRef<Article[]>(live);
  const list = useMemo(() => {
    if (live.some((article) => article.id === id)) return live;
    const before = kept.current.findIndex((article) => article.id === id);
    if (before < 0) return live;
    const current = articles.find((article) => article.id === id);
    if (!current) return live;
    const next = [...live];
    next.splice(Math.min(before, next.length), 0, current);
    return next;
  }, [live, id, articles]);
  useEffect(() => {
    kept.current = list;
  }, [list]);
  const index = list.findIndex((article) => article.id === id);

  const open = useCallback(
    (article: Article | undefined) => {
      if (!article) return;
      navigate(`/read/${article.id}`, {
        replace: true,
        state: { from: source.from },
      });
      window.scrollTo({ top: 0 });
    },
    [navigate, source.from],
  );
  const step = useCallback(
    (by: 1 | -1) => open(list[index + by]),
    [open, list, index],
  );
  const afterLeave = useCallback(
    () => open(list[index + 1] ?? list[index - 1]),
    [open, list, index],
  );

  // The page knows it is a desk: the reader moves over for the list.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.desk = "reading";
    return () => {
      delete root.dataset.desk;
    };
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (focus) root.dataset.focus = "";
    else delete root.dataset.focus;
    return () => {
      delete root.dataset.focus;
    };
  }, [focus]);

  // ↑ ↓ J K step, Return is focus, Escape leaves it. A field, a menu or a
  // dialog keeps its keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event))
        return;
      const target = event.target as HTMLElement;
      const key = event.key;
      if (key === "ArrowDown" || key === "j") step(1);
      else if (key === "ArrowUp" || key === "k") step(-1);
      // Return on a link or a button reached by keys is that control's.
      else if (
        key === "Enter" &&
        !(target.closest("a, button") && target.matches(":focus-visible"))
      )
        setFocus(!focus);
      else if (key === "Escape" && focus) setFocus(false);
      else return;
      event.preventDefault();
      // Escape in focus is the desk's, not the reader's Back.
      event.stopImmediatePropagation();
    };
    // Before the reader's own keys.
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [step, focus]);

  const commands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: "focus",
        label: focus ? "Leave focus" : "Focus on the article",
        icon: focus ? <Minimize2 size={15} /> : <Maximize2 size={15} />,
        keys: "↵",
        run: () => setFocus(!focus),
      },
      {
        id: "next",
        label: "Next article",
        icon: <ArrowDown size={15} />,
        keys: "J",
        run: () => step(1),
      },
      {
        id: "previous",
        label: "Previous article",
        icon: <ArrowUp size={15} />,
        keys: "K",
        run: () => step(-1),
      },
    ],
    [focus, step],
  );
  usePaletteCommands(commands);

  const desk = useMemo<Desk>(
    () => ({ list, index, focus, setFocus, step, afterLeave }),
    [list, index, focus, step, afterLeave],
  );
  const title = folders.find((item) => item.id === source.folder)!.title;

  return (
    <DeskContext.Provider value={desk}>
      <div className="desk-side" aria-hidden={focus || undefined} inert={focus}>
        <Rail folder={source.folder} icons={RAIL_ICONS} />
        <ReadingList
          title={title}
          topic={source.topic}
          query={source.query}
          list={list}
          current={id}
          onOpen={open}
          onFocus={() => setFocus(true)}
        />
      </div>
      {children}
    </DeskContext.Provider>
  );
}

function ReadingList({
  title,
  topic,
  query,
  list,
  current,
  onOpen,
  onFocus,
}: {
  title: string;
  topic: string | null;
  query: string;
  list: Article[];
  current: string;
  onOpen: (article: Article) => void;
  onFocus: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // The open article stays in view as the keys step through the list.
  useEffect(() => {
    const row = scroller.current?.querySelector<HTMLElement>(
      `[data-id="${current}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <section className="reading-list" aria-label={`${title} list`}>
      <header className="reading-list-head">
        <h2>{title}</h2>
        {(topic || query) && (
          <span className="reading-list-filter">{topic ?? `“${query}”`}</span>
        )}
        <span className="reading-list-count">
          {list.length.toLocaleString()}
        </span>
      </header>
      <div className="reading-list-rows" ref={scroller}>
        {list.map((article) => (
          <ReadingRow
            key={article.id}
            article={article}
            current={article.id === current}
            onOpen={onOpen}
            onFocus={onFocus}
          />
        ))}
      </div>
    </section>
  );
}

const ReadingRow = memo(function ReadingRow({
  article,
  current,
  onOpen,
  onFocus,
}: {
  article: Article;
  current: boolean;
  onOpen: (article: Article) => void;
  onFocus: () => void;
}) {
  return (
    <button
      type="button"
      className="reading-row"
      data-id={article.id}
      aria-current={current || undefined}
      data-read={(article.read && !current) || undefined}
      onClick={() => onOpen(article)}
      onDoubleClick={onFocus}
    >
      <span className="reading-row-icon" aria-hidden>
        {article.favicon ? (
          <img src={article.favicon} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span style={{ background: `hsl(${hue(article.host)} 45% 55%)` }} />
        )}
      </span>
      <span className="reading-row-text">
        <span className="reading-row-title">{article.title}</span>
        <span className="reading-row-meta">
          {article.host}
          {article.copy && ` · ${minutes(article.copy.words)} min`}
        </span>
      </span>
    </button>
  );
});

function hue(host: string) {
  let hash = 0;
  for (const char of host) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash) % 360;
}

/** ↑ ↓ and the place in the list, in the reader's bar in place of Back. */
export function DeskSteps() {
  const desk = useDesk();
  if (!desk) return null;
  const { list, index, step } = desk;
  return (
    <div className="desk-steps">
      <Tip label="Previous" keys="K">
        <button
          type="button"
          className="icon-button"
          aria-label="Previous article"
          disabled={index <= 0}
          onClick={() => step(-1)}
        >
          <ArrowUp size={17} strokeWidth={1.9} />
        </button>
      </Tip>
      <Tip label="Next" keys="J">
        <button
          type="button"
          className="icon-button"
          aria-label="Next article"
          disabled={index < 0 || index >= list.length - 1}
          onClick={() => step(1)}
        >
          <ArrowDown size={17} strokeWidth={1.9} />
        </button>
      </Tip>
      {index >= 0 && (
        <span className="desk-place">
          {index + 1} of {list.length.toLocaleString()}
        </span>
      )}
    </div>
  );
}

/** Focus: the rail and the list step away, at the bar's end. */
export function DeskFocus() {
  const desk = useDesk();
  if (!desk) return null;
  const { focus, setFocus } = desk;
  return (
    <Tip label={focus ? "Leave focus" : "Focus"} keys={focus ? "esc" : "↵"}>
      <button
        type="button"
        className="icon-button desk-focus"
        aria-label={focus ? "Leave focus" : "Focus on the article"}
        aria-pressed={focus}
        onClick={() => setFocus(!focus)}
      >
        {focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>
    </Tip>
  );
}
