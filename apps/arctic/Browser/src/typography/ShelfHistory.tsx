import { ChevronLeft, Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { inFolder, matches, sortFolder, type Article } from "../articles";
import { typing } from "../Palette";
import type { ShelfRecord } from "../shelfSync";
import { articleActions, useActions } from "../ui";
import { ShelfArt, ShelfFavicon } from "./ShelfArt";
import { ShelfLink } from "./ShelfLink";
import type { StudyPreferences } from "./Study";
import "./shelf-history.css";

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const pageSize = 50;

function byDay(visits: Article[]) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const groups = new Map<string, Article[]>();
  for (const visit of visits) {
    const date = new Date(visit.lastVisitedAt!);
    const label =
      date.toDateString() === today.toDateString()
        ? "Today"
        : date.toDateString() === yesterday.toDateString()
          ? "Yesterday"
          : date.toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
              ...(date.getFullYear() !== today.getFullYear() && {
                year: "numeric",
              }),
            });
    const group = groups.get(label);
    if (group) group.push(visit);
    else groups.set(label, [visit]);
  }
  return groups;
}

export function ShelfHistory({
  articles,
  records,
  prefs,
  back,
}: {
  articles: Article[];
  records: Map<string, ShelfRecord>;
  prefs: StudyPreferences["prefs"];
  back: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const actions = useActions();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const topic = params.get("topic");
  const field = useRef<HTMLInputElement>(null);
  // Keep the visible range on the history entry so Back can restore deep scroll.
  const limit: number = location.state?.limit ?? pageSize;
  function filter(value: string, tag = topic) {
    const next = new URLSearchParams();
    if (value) next.set("q", value);
    if (tag) next.set("topic", tag);
    void setParams(next, {
      replace: true,
      flushSync: true,
      state: { fromSettings: location.state?.fromSettings },
    });
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        document.querySelector(
          "dialog[open], .menu, [data-lift-menu], .detent-sheet-overlay",
        )
      )
        return;
      if (
        event.key === "/" &&
        !typing(event) &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        event.preventDefault();
        field.current?.select();
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (query || topic) filter("", null);
        else back();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const visits = sortFolder(
    articles.filter(
      (a) =>
        inFolder(a, "history") &&
        (!topic || a.tags.includes(topic)) &&
        (!query || matches(a, query)),
    ),
    "history",
  );
  function menu(a: Article) {
    const record = records.get(a.id);
    const { library, reading, original, copyLink, remove } = articleActions(
      a,
      actions,
      !!record && "rank" in record,
    );
    const action = ({ label, icon, run, danger }: typeof remove) => ({
      label,
      icon,
      onSelect: run,
      destructive: danger,
    });
    return [
      ...[...library, ...reading, copyLink, original].map(action),
      { type: "separator" as const },
      action(remove),
    ];
  }

  return (
    <main
      className="shelf-study shelf-history"
      data-palette={prefs.palette}
      data-colour={prefs.mode}
      data-compact={prefs.compact || undefined}
    >
      <header>
        <div className="history-title">
          <button
            className="shelf-icon"
            aria-label={
              location.state?.fromSettings
                ? "Back to settings"
                : "Back to library"
            }
            onClick={back}
          >
            <ChevronLeft />
          </button>
          <h1>History</h1>
        </div>
        <label>
          <Search size={17} />
          <input
            type="search"
            ref={field}
            aria-label="Search history"
            placeholder="Search history"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
      </header>
      {topic && (
        <button className="history-topic" onClick={() => filter(query, null)}>
          {topic} <X size={14} />
        </button>
      )}
      {Array.from(byDay(visits.slice(0, limit)), ([day, group]) => (
        <section key={day}>
          <div className="shelf-heading">
            <h2>{day}</h2>
          </div>
          {group.map((a) => (
            <div
              key={a.id}
              className="shelf-row"
              data-illustrated={!prefs.compact || undefined}
            >
              <ShelfLink
                label={a.title}
                items={() => menu(a)}
                onClick={() =>
                  void navigate("/read/" + a.id, {
                    state: { from: location.pathname + location.search },
                  })
                }
              >
                {!prefs.compact && <ShelfArt src={a.image} />}
                <strong>{a.title}</strong>
                <small>
                  {!prefs.compact && a.favicon && (
                    <ShelfFavicon url={a.url} src={a.favicon} pending={false} />
                  )}
                  <span className="shelf-domain">{a.host}</span>
                  <time dateTime={new Date(a.lastVisitedAt!).toISOString()}>
                    {clock.format(a.lastVisitedAt)}
                  </time>
                </small>
              </ShelfLink>
            </div>
          ))}
        </section>
      ))}
      {visits.length > limit && (
        <button
          className="search-close"
          onClick={() =>
            void setParams(params, {
              replace: true,
              preventScrollReset: true,
              state: { ...location.state, limit: limit + pageSize },
            })
          }
        >
          Show older articles
        </button>
      )}
      {!visits.length && (
        <div className="shelf-empty" role="status">
          {query || topic ? (
            <>
              <p>No matching articles.</p>
              <button onClick={() => filter("", null)}>Clear search</button>
            </>
          ) : (
            <p>
              Articles you open will appear here, even if you don’t save them.
            </p>
          )}
        </div>
      )}
    </main>
  );
}
