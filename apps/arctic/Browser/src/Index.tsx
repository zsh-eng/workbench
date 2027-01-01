import { CachedImage } from "./Cover";
import { Link2, Search } from "lucide-react";
import { memo, useMemo, useState, type ReactNode, type RefObject } from "react";
import type { SyncSummary } from "@zsh-eng/local-sync";
import { Link } from "react-router-dom";
import { folders, minutes, type Article, type Folder } from "./articles";
import { addLink, useShow } from "./AddLink";
import { useTextFetch } from "./fetch-text";
import { canonicalURL } from "./links";
import { useProgress } from "./position";
import { reportError, useSession, useStatusText } from "./state";
import { AccountMenu, CardMenuButton } from "./ui";

/*
 * The library in a wide window: a quiet line at the top, one field that
 * searches or saves a pasted link, and the articles as a list of titles,
 * grouped by when they were saved. Pictures wait for the article itself.
 */

/** The top line: the mark, the three shelves, and the account. */
export function Masthead({ folder }: { folder: Folder }) {
  const status = useStatusText();
  return (
    <header className="masthead">
      <Link to="/" className="mark" aria-label="Arctic">
        <img src="/icon-64.png" alt="" />
      </Link>
      <nav className="shelves" aria-label="Library">
        {folders
          .filter((item) => item.id !== "history")
          .map((item) => (
            <Link
              key={item.id}
              to={item.path}
              className="masthead-shelf"
              aria-current={item.id === folder ? "page" : undefined}
            >
              {item.title}
            </Link>
          ))}
        <Link to="/shelf" className="masthead-shelf">
          Reading shelf
        </Link>
      </nav>
      <div className="masthead-end">
        <StatusNote status={status} />
        <AccountMenu />
      </div>
    </header>
  );
}

/** Whether typed text is an address to save rather than words to find. */
function linkIn(text: string) {
  const value = text.trim();
  if (/\s/.test(value) || value.length < 4) return null;
  const withScheme = /^https?:\/\//i.test(value)
    ? value
    : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(value)
      ? `https://${value}`
      : null;
  return withScheme && canonicalURL(withScheme) ? withScheme : null;
}

/**
 * One field for the two things a library is asked: find an article, or keep
 * a new one. Words filter the list as they are typed; an address offers to
 * save, and a pasted one saves at once.
 */
export function OneField({
  query,
  onQuery,
  input,
  count,
  folder,
  topics,
}: {
  query: string;
  onQuery: (value: string) => void;
  input: RefObject<HTMLInputElement | null>;
  /** How many articles show, at the field's end; the restore island folds there. */
  count: ReactNode;
  folder: Folder;
  /** The shelf's topics, offered under the field while it has focus. */
  topics?: ReactNode;
}) {
  const session = useSession();
  const show = useShow();
  const link = linkIn(query);
  const save = (value: string) => {
    onQuery("");
    void addLink(session, value, show).catch(reportError);
  };
  const shelf = folders.find((item) => item.id === folder)!.title;
  return (
    <div className="one-field" data-link={link ? "" : undefined}>
      <label className="one-field-box">
        {link ? (
          <Link2 size={17} strokeWidth={1.8} aria-hidden />
        ) : (
          <Search size={17} strokeWidth={1.8} aria-hidden />
        )}
        <span className="visually-hidden">Search or paste a link</span>
        <input
          ref={input}
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            folder === "saved"
              ? "Search or paste a link"
              : `Search ${shelf.toLowerCase()}`
          }
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            // A whole address pasted into an empty field is a link to keep.
            if (query.trim() || !/^https?:\/\/\S+$/i.test(text.trim())) return;
            if (!canonicalURL(text.trim())) return;
            event.preventDefault();
            save(text.trim());
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && link) {
              event.preventDefault();
              save(link);
            } else if (event.key === "Escape") {
              onQuery("");
              event.currentTarget.blur();
            }
          }}
        />
        {link ? (
          <button
            type="button"
            className="one-field-save"
            onClick={() => save(link)}
          >
            Save <kbd>↵</kbd>
          </button>
        ) : (
          <span className="one-field-count">{count}</span>
        )}
      </label>
      {topics && !query && (
        // Pressing a topic keeps the field's focus until the click, so the
        // tray stays for it; then the tray closes onto the chosen list.
        <div
          className="one-field-topics"
          role="group"
          aria-label="Topics"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => input.current?.blur()}
        >
          {topics}
        </div>
      )}
    </div>
  );
}

type Group = { label: string; articles: Article[] };

const DAY = 24 * 60 * 60 * 1000;
const MONTH = new Intl.DateTimeFormat(undefined, { month: "long" });
const MONTH_YEAR = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
});

/**
 * "Today", "Yesterday", "This week", then the month, with its year when not
 * this one. Formatting a date is slow next to the rest, so each month is
 * named once.
 */
function labeller(now: Date) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const year = now.getFullYear();
  const months = new Map<number, string>();
  return (time: number) => {
    if (time >= today) return "Today";
    if (time >= today - DAY) return "Yesterday";
    if (time >= today - 6 * DAY) return "This week";
    const date = new Date(time);
    const key = date.getFullYear() * 12 + date.getMonth();
    let label = months.get(key);
    if (!label) {
      label = (date.getFullYear() === year ? MONTH : MONTH_YEAR).format(date);
      months.set(key, label);
    }
    return label;
  };
}

const timeIn = (article: Article, folder: Folder) =>
  folder === "history"
    ? article.lastVisitedAt
    : folder === "favourites"
      ? (article.favouritedAt ?? article.savedAt)
      : article.savedAt;

/** The list in its order, cut where the day or month of its time changes. */
function grouped(articles: Article[], folder: Folder, flat: boolean) {
  if (flat) return [{ label: "", articles }];
  const label = labeller(new Date());
  const groups: Group[] = [];
  for (const article of articles) {
    const time = timeIn(article, folder);
    const name = time ? label(time) : "Earlier";
    const last = groups.at(-1);
    if (last?.label === name) last.articles.push(article);
    else groups.push({ label: name, articles: [article] });
  }
  return groups;
}

/**
 * The articles as titles, grouped by time; a search shows its matches in one
 * run. It renders again only when its articles change, not when the page
 * around it does (opening an article changes the location).
 */
export const IndexList = memo(function IndexList({
  articles,
  folder,
  searching,
  copies,
  sites,
  state,
  listRef,
  intent,
}: {
  articles: Article[];
  folder: Folder;
  searching: boolean;
  /** Every text record is here: an article without one has none. */
  copies: boolean;
  /** Each host's own name (siteNames). */
  sites: Map<string, string>;
  state: { from: string };
  listRef: RefObject<HTMLElement | null>;
  intent: Record<string, unknown>;
}) {
  const groups = useMemo(
    () => grouped(articles, folder, searching),
    [articles, folder, searching],
  );
  return (
    <main
      className="grid index-list"
      data-copies={copies ? "" : undefined}
      ref={listRef}
      {...intent}
    >
      {groups.map((group) => (
        <section key={group.label || "all"} className="index-group">
          {group.label && <h2 className="index-label">{group.label}</h2>}
          {group.articles.map((article) => (
            <Row
              key={article.id}
              article={article}
              site={article.site ?? sites.get(article.host) ?? article.host}
              state={state}
            />
          ))}
        </section>
      ))}
    </main>
  );
});

const Row = memo(function Row({
  article,
  site,
  state,
}: {
  article: Article;
  /** The site's name, or its host. */
  site: string;
  state: { from: string };
}) {
  const progress = useProgress(article.id);
  const left =
    article.copy && progress
      ? Math.max(1, Math.round(minutes(article.copy.words) * (1 - progress)))
      : 0;
  return (
    <div
      className="card row"
      data-id={article.id}
      data-read={article.read || undefined}
      data-copy={article.copy ? "" : undefined}
    >
      <Link to={`/read/${article.id}`} state={state} className="row-link">
        <span className="row-icon">
          <Favicon src={article.favicon} host={article.host} />
        </span>
        <span className="row-title">{article.title}</span>
        <span className="row-meta">
          <span className="row-host">{site}</span>
          <RowTime article={article} left={left} />
        </span>
      </Link>
      <CardMenuButton article={article} />
    </div>
  );
});

/**
 * The minutes it takes, or the minutes left in a started one. An article
 * whose text is on its way says so; one whose page gave none says that.
 */
function RowTime({ article, left }: { article: Article; left: number }) {
  const fetching = useTextFetch(article.id) === "fetching";
  let text: ReactNode;
  if (!article.copy)
    text = fetching ? (
      <span className="row-fetching">Fetching</span>
    ) : (
      // Shown once every text record is here (styles.css).
      <span className="no-text">No text</span>
    );
  else if (left) text = <span className="row-left">{left} min left</span>;
  else text = `${minutes(article.copy.words)} min`;
  return <span className="row-time">{text}</span>;
}

/** A new device's list before its links arrive: still rows in its shape. */
export function IndexWaiting() {
  return (
    <main className="grid index-list waiting" aria-busy="true">
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className="row" aria-hidden>
          <div className="row-link">
            <span className="bone row-icon" />
            <span
              className="bone"
              style={{ width: `${45 + ((index * 23) % 40)}%` }}
            />
            <span className="bone row-bone-time" />
          </div>
        </div>
      ))}
    </main>
  );
}

/** A shelf with nothing in it, or a search with no matches. */
export function IndexEmpty({ title, body }: { title: string; body: string }) {
  return (
    <div className="index-empty">
      <p className="index-empty-title">{title}</p>
      <p>{body}</p>
    </div>
  );
}

/** The site's icon, or its initial in the same square, so lines align. */
export function Favicon({ src, host }: { src?: string; host: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return (
      <span className="favicon" aria-hidden>
        {host.charAt(0).toUpperCase()}
      </span>
    );
  return (
    <CachedImage
      kind="icon"
      className="favicon"
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

/** Sync state that needs the reader's attention: offline, signed out, failing. */
export function StatusNote({ status }: { status: SyncSummary }) {
  if (!status.attention) return null;
  return (
    <span className="status-note" title={status.detail}>
      {status.label}
    </span>
  );
}
