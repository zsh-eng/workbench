import { ArrowDown, ArrowUp } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useMatches, useNavigate } from "react-router-dom";
import {
  folders,
  inFolder,
  matches,
  sortFolder,
  type Article,
  type Folder,
} from "./articles";
import { typing, usePaletteCommands, type PaletteCommand } from "./Palette";
import { useArticles } from "./state";

/*
 * The run an article was opened from: its folder, with its topic and
 * search, in the library's order. An article knows the one after it, so
 * finishing one leads to the next (the reader's end, and E), and J and K
 * step through the run, at every width.
 */

interface Run {
  list: Article[];
  index: number;
  /** The article after this one in the run. */
  next: Article | undefined;
  step: (by: 1 | -1) => void;
  /** Opens the next article after this one is archived; after the last, the run's folder. */
  afterLeave: () => void;
  /** The run's folder, as the reader names it. */
  title: string;
}

const RunContext = createContext<Run | null>(null);

/** The run the open article belongs to. */
export function useDesk() {
  return useContext(RunContext);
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
  if (!id) return <>{children}</>;
  return <RunFrame id={id}>{children}</RunFrame>;
}

function RunFrame({ id, children }: { id: string; children: ReactNode }) {
  const navigate = useNavigate();
  const articles = useArticles();
  const source = useSource();
  const location = useLocation();
  const popHistory = source.folder === "history" && location.key !== "default";

  // The run as it was when the article opened keeps an archived one in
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
  // Opening a story updates lastVisitedAt. Keep the History order we
  // stepped into while still accepting edits and removals from sync.
  const [historyOrder] = useState(() =>
    source.folder === "history"
      ? new Map(live.map((article, i) => [article.id, i]))
      : undefined,
  );
  const kept = useRef<Article[]>(live);
  const list = useMemo(() => {
    if (historyOrder && source.folder === "history") {
      const rank = (a: Article) => historyOrder.get(a.id) ?? historyOrder.size;
      return [...live].sort((a, b) => rank(a) - rank(b));
    }
    if (live.some((article) => article.id === id)) return live;
    const before = kept.current.findIndex((article) => article.id === id);
    if (before < 0) return live;
    const current = articles.find((article) => article.id === id);
    if (!current) return live;
    const next = [...live];
    next.splice(Math.min(before, next.length), 0, current);
    return next;
  }, [live, id, articles, source.folder, historyOrder]);
  useEffect(() => {
    kept.current = list;
  }, [list]);
  const index = list.findIndex((article) => article.id === id);
  const next = index < 0 ? undefined : list[index + 1];

  const open = useCallback(
    (article: Article | undefined) => {
      if (!article) {
        if (popHistory) void navigate(-1);
        else void navigate(source.from);
        return;
      }
      navigate(`/read/${article.id}`, {
        replace: true,
        state: { from: source.from },
      });
    },
    [navigate, source.from, popHistory],
  );
  const step = useCallback(
    (by: 1 | -1) => {
      const target = list[index + by];
      if (target) open(target);
    },
    [open, list, index],
  );
  const afterLeave = useCallback(() => open(next), [open, next]);

  // J and K step through the run. A field, a menu or a dialog keeps its keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event))
        return;
      if (
        document.querySelector(
          ".detent-sheet-overlay, .study-menu, .article-find, [data-arctic-stream-notebook], dialog[open]",
        )
      )
        return;
      if (event.key === "j") step(1);
      else if (event.key === "k") step(-1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  const commands = useMemo<PaletteCommand[]>(
    () => [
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
    [step],
  );
  usePaletteCommands(commands);

  const title = folders.find((item) => item.id === source.folder)!.title;
  const run = useMemo<Run>(
    () => ({ list, index, next, step, afterLeave, title }),
    [list, index, next, step, afterLeave, title],
  );
  return <RunContext.Provider value={run}>{children}</RunContext.Provider>;
}
