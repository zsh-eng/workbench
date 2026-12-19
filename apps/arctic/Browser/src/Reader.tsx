import { Popover } from "@base-ui/react/popover";
import {
  ALargeSmall,
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Check,
  ChevronLeft,
  MoreHorizontal,
  Star,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { formatPublishedDate } from "@workbench/arctic-links";
import { cleanByline } from "./content";
import { useDesk } from "./Desk";
import { Favicon } from "./Index";
import {
  edits,
  editLibrary,
  folders,
  minutes,
  siteNames,
  type Article,
} from "./articles";
import { useTypeset } from "./typeset";
import { SIZES, getSettings, updateSettings } from "./settings";
import {
  AppearanceControls,
  ReadingControls,
  TextControls,
} from "./SettingsPage";
import {
  useArticles,
  useCopiesRestored,
  useDerived,
  useSession,
  useSyncing,
} from "./state";
import { articleText, isCover, readyText, type Text } from "./text";
import { fetchTextNow, useTextFetch } from "./fetch-text";
import { duration, readingSessions, useReadingClock } from "./reading";
import { readPosition, savePosition } from "./position";
import { NotesPanel, Passages } from "./Passages";
import { Sheet, useCompact } from "./surface";
import { ArticleMenu, Tip, useActions, usePageTitle } from "./ui";

export function Reader() {
  const { id = "" } = useParams();
  const articles = useArticles();
  const article = articles.find((item) => item.id === id);
  const syncing = useSyncing();
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const back = () =>
    from && location.key !== "default" ? navigate(-1) : navigate(from ?? "/");

  // An open counts as a visit, as on the phone: read, and in History.
  const visited = useRef("");
  useEffect(() => {
    if (!article || visited.current === article.id) return;
    visited.current = article.id;
    editLibrary(session.arctic, article, edits.visit()).then(
      () => session.syncSoon(5000),
      () => {},
    );
  }, [article, session]);

  usePageTitle(article?.title);

  if (!article)
    return (
      <>
        <ReaderBar onBack={back} from={from} />
        <div className="quiet-page">
          {syncing
            ? "Opening the article…"
            : "This article is not in your library."}
        </div>
      </>
    );
  return (
    <Page
      key={article.id}
      article={article}
      site={
        article.site ?? siteNames(articles).get(article.host) ?? article.host
      }
      from={from}
      onBack={back}
    />
  );
}

function Page({
  article,
  site,
  from,
  onBack,
}: {
  article: Article;
  /** The site's name, or its host. */
  site: string;
  from?: string;
  onBack: () => void;
}) {
  const session = useSession();
  const actions = useActions();
  // At a desk an archived article gives way to the next in the list.
  const desk = useDesk();
  const leave = desk ? desk.afterLeave : onBack;
  const location = useLocation();
  const file = article.copy?.file;
  const prose = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  // The Highlights page and the Notes panel open a passage.
  const [reveal, setReveal] = useState(() => {
    const passage = (location.state as { passage?: string } | null)?.passage;
    return passage ? { id: passage } : undefined;
  });
  // The route loader reads the text first, so it usually arrives with the page.
  const [body, setBody] = useState<Text | undefined>(() => readyText(article));
  // When the text starts with the cover image, the text's own copy (with its
  // caption) is the cover. A text that arrives late drops its copy instead, so
  // nothing moves.
  const [textCover] = useState(
    () => !!body && "html" in body && body.withoutLead !== undefined,
  );
  // A description that the text repeats in its opening is said once. It is
  // weighed when the text first arrives, before that frame is painted, so it
  // never shows and then goes.
  const [repeats, setRepeats] = useState(() =>
    body && "html" in body ? opensWith(body.html, article.subtitle) : undefined,
  );

  // Try again asks for a text that could not load, once more.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!file) return;
    let current = true;
    void articleText(session, article).then(
      (text) => current && text && setBody(text),
    );
    return () => {
      current = false;
    };
  }, [file, session, article, attempt]);

  const text = body?.file === file ? body : undefined;
  useLayoutEffect(() => {
    if (text && "html" in text) performance.mark("arctic:text");
  }, [text]);
  const leads = !!text && "html" in text && text.withoutLead !== undefined;
  const suppressesCover = !!text && "html" in text && text.suppressCover === true;
  const [smallCover, setSmallCover] = useState(false);
  const cover =
    !!article.image && !(textCover && leads) && !suppressesCover && !smallCover;

  const readable = !!text && "html" in text;
  useLayoutEffect(() => {
    if (repeats === undefined && text && "html" in text)
      setRepeats(opensWith(text.html, article.subtitle));
  }, [repeats, text, article.subtitle]);
  // Without a text to weigh it against (none yet, or none at all), the
  // description shows.
  const dek =
    !!article.subtitle &&
    (repeats === false ||
      (repeats === undefined && (!file || (!!text && !("html" in text)))));
  const html =
    text && "html" in text
      ? cover
        ? (text.withoutLead ?? text.html)
        : text.html
      : undefined;
  const feature = isFeature(article);
  const footnotes = useTypeset(prose, html, feature);
  useReadingPosition(article.id, readable);
  useReadingClock(session, article.url, readable);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement;
      // A sheet, menu, or popover takes the keys while it is open, even
      // before focus moves into it; Escape closes it, not the article.
      if (
        document.querySelector(
          ".detent-sheet-overlay, [data-arctic-stream-notebook]",
        )
      )
        return;
      if (
        key === "escape" &&
        document.querySelector(".menu, .passage-bar, .arctic-island")
      )
        return;
      // Size keys also work in the text panel, where their changes show.
      const sizing =
        (key === "=" || key === "+" || key === "-") &&
        !!target.closest(".type-panel");
      if (
        !sizing &&
        target.closest(
          "input, textarea, [contenteditable], [role=menu], [role=dialog]",
        )
      )
        return;
      if (key === "escape") onBack();
      else if (key === "f" && article.saved) void actions.favourite(article);
      else if (key === "e" && article.saved) {
        void actions.archive(article);
        if (!article.archived) leave();
      } else if (key === "n" && desk?.next) desk.step(1);
      else if (key === "o")
        window.open(article.url, "_blank", "noopener,noreferrer");
      else if (key === "=" || key === "+" || key === "-") {
        const size = getSettings().size + (key === "-" ? -1 : 1);
        if (size < SIZES.min || size > SIZES.max) return;
        updateSettings({ size });
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const author = cleanByline(article.copy?.byline);
  const published = formatPublishedDate(article.copy?.published);
  const details = [
    published,
    article.copy && `${minutes(article.copy.words)} min read`,
    article.savedAt &&
      `Saved ${new Date(article.savedAt).toLocaleDateString(undefined, {
        day: "numeric",
        month: "long",
        year:
          new Date(article.savedAt).getFullYear() === new Date().getFullYear()
            ? undefined
            : "numeric",
      })}`,
  ].filter((item): item is string => !!item);

  return (
    <>
      <ReaderBar
        onBack={onBack}
        from={from}
        article={article}
        onReveal={(id) => setReveal({ id })}
      />
      <article
        className="article sheet"
        data-opening={feature ? "feature" : undefined}
      >
        <div
          className="text-pen-layer passage-ink"
          ref={ink}
          aria-hidden="true"
        />
        <a
          className="article-source"
          href={article.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {article.favicon && (
            <img src={article.favicon} alt="" referrerPolicy="no-referrer" />
          )}
          {site}
        </a>
        <h1 className="article-title" data-length={titleLength(article.title)}>
          {article.title}
        </h1>
        {dek && <p className="dek">{article.subtitle}</p>}
        {(author || details.length > 0) && (
          <div className="byline">
            {author && <span className="byline-author">{author}</span>}
            {details.map((item) => (
              <span key={item}>{item}</span>
            ))}
            <ReadFor url={article.url} />
          </div>
        )}
        {cover && (
          <figure className="hero">
            <img
              src={article.image}
              alt=""
              referrerPolicy="no-referrer"
              decoding="async"
              ref={(image) => {
                if (image?.complete && image.naturalWidth && !isCover(image))
                  setSmallCover(true);
              }}
              onLoad={(event) =>
                !isCover(event.currentTarget) && setSmallCover(true)
              }
              onError={() => setSmallCover(true)}
            />
          </figure>
        )}
        {!file ? (
          <Missing article={article} />
        ) : !text ? null : "error" in text ? (
          <div className="missing">
            <p>{text.error}</p>
            <div className="actions">
              <button
                type="button"
                className="button"
                onClick={() => {
                  setBody(undefined);
                  setAttempt((count) => count + 1);
                }}
              >
                Try again
              </button>
            </div>
          </div>
        ) : (
          <div
            className="prose"
            ref={prose}
            dangerouslySetInnerHTML={{ __html: html! }}
            onClick={followFootnote}
          />
        )}
        {(!file || (text && "html" in text)) && (
          <Finish article={article} onLeave={leave} />
        )}
      </article>
      {(!file || (text && "html" in text)) && desk?.next && (
        <NextSheet article={desk.next} onOpen={() => desk.step(1)} />
      )}
      <Passages
        article={article}
        prose={prose}
        ink={ink}
        ready={readable}
        reveal={reveal}
        footnotes={footnotes}
      />
    </>
  );
}

/**
 * The end of an article: Done archives it and opens the next in the run,
 * which waits below like the next sheet in a pile (NextSheet). After the
 * last one, Done returns to the list.
 */
function Finish({
  article,
  onLeave,
}: {
  article: Article;
  onLeave: () => void;
}) {
  const actions = useActions();
  const desk = useDesk();
  const last = !desk?.next;
  return (
    <footer className="end">
      {article.saved ? (
        article.archived ? (
          <button
            type="button"
            className="button"
            onClick={() => void actions.archive(article)}
          >
            <ArchiveRestore size={17} />
            Move to Saved
          </button>
        ) : (
          <button
            type="button"
            className="button primary"
            onClick={() => {
              void actions.archive(article);
              onLeave();
            }}
          >
            <Check size={17} strokeWidth={2.2} />
            {last ? "Done" : "Done, next"}
            <kbd>E</kbd>
          </button>
        )
      ) : (
        <button
          type="button"
          className="button primary"
          onClick={() => void actions.save(article)}
        >
          Save to library
        </button>
      )}
      {article.saved && (
        <button
          type="button"
          className="button quiet"
          aria-pressed={article.favourite}
          onClick={() => void actions.favourite(article)}
        >
          <Star size={16} fill={article.favourite ? "currentColor" : "none"} />
          Favourite
        </button>
      )}
      <a
        className="button quiet"
        href={article.url}
        target="_blank"
        rel="noopener noreferrer"
      >
        Original <ArrowUpRight size={15} />
      </a>
      {last && desk && (
        <p className="end-note">The last one in {desk.title}.</p>
      )}
    </footer>
  );
}

/** The next article in the run, its top showing below this one's sheet. */
function NextSheet({
  article,
  onOpen,
}: {
  article: Article;
  onOpen: () => void;
}) {
  const articles = useArticles();
  const site =
    article.site ?? siteNames(articles).get(article.host) ?? article.host;
  return (
    <button
      type="button"
      className="next-sheet"
      onClick={onOpen}
      aria-label={`Next: ${article.title}`}
    >
      <span className="next-sheet-label">
        Up next <kbd>N</kbd>
      </span>
      <span className="next-sheet-source">
        <Favicon src={article.favicon} host={article.host} />
        <span>{site}</span>
        {article.copy && (
          <span className="next-sheet-minutes">
            {minutes(article.copy.words)} min
          </span>
        )}
      </span>
      <span className="next-sheet-title">{article.title}</span>
      {article.subtitle && (
        <span className="next-sheet-dek">{article.subtitle}</span>
      )}
    </button>
  );
}

/** Whether the first words of the text include the description. */
function opensWith(html: string, description: string) {
  const words = (value: string) =>
    value
      // A footnote's mark is not in the description: "palantir¹ from".
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&[a-z#0-9]+;/gi, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .toLowerCase();
  const start = words(description).slice(0, 80);
  return (
    start.length >= 24 &&
    words(html.slice(0, 6000)).slice(0, 900).includes(start)
  );
}

/** Time spent on this article so far, on every device. */
function ReadFor({ url }: { url: string }) {
  const sessions = useDerived(useSession().reading, readingSessions);
  const seconds = useMemo(
    () =>
      sessions
        .filter((visit) => visit.subject.id === url)
        .reduce((sum, visit) => sum + visit.activeMs / 1000, 0),
    [sessions, url],
  );
  if (seconds < 30) return null;
  return (
    <Link to="/reading" className="read-for">
      Read for {duration(seconds)}
    </Link>
  );
}

/**
 * A title's length, for its size: a short one can be set large, and a long
 * one steps down so it stays within three or four lines (calm.css).
 */
function titleLength(title: string) {
  const length = [...title].length;
  return length <= 32 ? "short" : length <= 60 ? "medium" : "long";
}

/**
 * A footnote's mark goes to its note, and the note's ↩ back to the mark,
 * here rather than on the publisher's page: in the margin, the note there
 * answers (Margin.tsx); otherwise the page scrolls to it.
 */
function followFootnote(event: MouseEvent<HTMLElement>) {
  const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
  const hash = link && /#(fn(?:ref)?:[^#]+)$/.exec(link.href)?.[1];
  if (!link || !hash) return;
  const target = event.currentTarget.querySelector<HTMLElement>(
    `[id="${CSS.escape(decodeURIComponent(hash))}"]`,
  );
  if (!target) return;
  event.preventDefault();
  const note = hash.startsWith("fn:")
    ? document.querySelector<HTMLElement>(
        `.sidenote[data-id="${CSS.escape(decodeURIComponent(hash))}"]`,
      )
    : null;
  if (note) {
    note.dataset.flash = "";
    setTimeout(() => delete note.dataset.flash, 1400);
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "center" });
}

/**
 * A long read whose title is short enough to centre opens as a magazine
 * feature does: the title centred, with room above and below it.
 */
const FEATURE_MINUTES = 10;
const FEATURE_TITLE = 90;
function isFeature(article: Article) {
  return (
    !!article.copy &&
    minutes(article.copy.words) >= FEATURE_MINUTES &&
    article.title.length <= FEATURE_TITLE
  );
}

/**
 * An article without text. Opening it asks for the page's text at once; while
 * that runs, the page says so, and the text replaces this when it arrives.
 * A page that gave none says why, with the original a click away.
 */
function Missing({ article }: { article: Article }) {
  const session = useSession();
  const fetch = useTextFetch(article.id);
  // A new device asks once its text records are here, so a copy on its way
  // is not fetched again.
  const restored = useCopiesRestored();
  useEffect(() => {
    if (restored) void fetchTextNow(session, article);
    // Once for each article opened.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [session, article.id, restored]);
  if (fetch === "fetching")
    return (
      <div className="missing fetching" role="status">
        <p>
          <strong>Getting the text from {article.host}…</strong>
          It shows here in a moment, and on your other devices after.
        </p>
      </div>
    );
  return (
    <div className="missing">
      <p>
        <strong>
          {fetch
            ? `No text: ${fetch.failed}.`
            : "No text for this article yet."}
        </strong>
        Read it at {article.host}. Arctic can keep a copy of a page you open in
        this browser, so the text is here next time.
      </p>
      <div className="actions">
        <a
          className="button"
          href={article.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read at {article.host} <ArrowUpRight size={16} />
        </a>
        <Link className="button quiet" to={`/copies?article=${article.id}`}>
          Keep a copy
        </Link>
      </div>
    </div>
  );
}

function ReaderBar({
  onBack,
  from,
  article,
  onReveal,
}: {
  onBack: () => void;
  from?: string;
  article?: Article;
  onReveal?: (id: string) => void;
}) {
  const compact = useCompact();
  const bar = useRef<HTMLDivElement>(null);
  const label = useMemo(() => {
    const path = (from ?? "/").split("?")[0];
    if (path === "/reading") return "Reading";
    if (path === "/highlights") return "Highlights";
    return folders.find((folder) => folder.path === path)?.title ?? "Library";
  }, [from]);

  // The bars step aside while reading down and return on any upward scroll,
  // and at the end of the article, where its actions are.
  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    let covered = false;
    const update = () => {
      frame = 0;
      const element = bar.current;
      if (!element) return;
      const y = window.scrollY;
      // A sheet holds the page still; its scrolls are not the reader's. The
      // bars come back when it closes.
      if (
        document.querySelector(
          ".detent-sheet-overlay, [data-arctic-stream-notebook]",
        )
      ) {
        covered = true;
        last = y;
        return;
      }
      if (covered) {
        covered = false;
        last = y;
        element.removeAttribute("data-hidden");
      }
      const max = document.documentElement.scrollHeight - window.innerHeight;
      element.style.setProperty(
        "--progress",
        String(max > 0 ? Math.min(1, y / max) : 0),
      );
      element.toggleAttribute("data-scrolled", y > 4);
      if (Math.abs(y - last) > 6) {
        const hidden = y > last && y > 160 && y < max - 120;
        element.toggleAttribute("data-hidden", hidden);
        last = y;
      }
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [compact]);

  const back = (
    <button
      type="button"
      className="back"
      onClick={onBack}
      aria-label={compact ? `Back to ${label}` : undefined}
    >
      <ChevronLeft size={compact ? 22 : 20} />
      {!compact && label}
    </button>
  );
  const actions = article && (
    <ArticleActions article={article} onBack={onBack} onReveal={onReveal} />
  );
  // A phone holds everything in one toolbar at the bottom, in thumb reach;
  // the top of the screen is the article's.
  if (compact)
    return (
      <div className="dock" ref={bar} role="toolbar" aria-label="Article">
        {back}
        {actions}
        <div className="progress" />
      </div>
    );
  return (
    <div className="bar reader-bar" ref={bar}>
      {back}
      {actions}
      <div className="progress" />
    </div>
  );
}

/** Notes, text, favourite, archive and more: in the top bar, or a phone's dock. */
function ArticleActions({
  article,
  onBack,
  onReveal,
}: {
  article: Article;
  onBack: () => void;
  onReveal?: (id: string) => void;
}) {
  const actions = useActions();
  const desk = useDesk();
  const compact = useCompact();
  const leave = desk ? desk.afterLeave : onBack;
  const done = !compact && article.saved && !article.archived;
  return (
    <div className="actions">
      {article.copy && onReveal && (
        <NotesPanel article={article} onReveal={onReveal} />
      )}
      <TypePanel />
      {article.saved && (
        <>
          <Tip
            label={article.favourite ? "Remove from Favourites" : "Favourite"}
            keys="F"
          >
            <button
              type="button"
              className="icon-button"
              aria-label="Favourite"
              aria-pressed={article.favourite}
              onClick={() => void actions.favourite(article)}
            >
              <Star size={19} />
            </button>
          </Tip>
          {!done && (
            <Tip
              label={article.archived ? "Move to Saved" : "Archive"}
              keys="E"
            >
              <button
                type="button"
                className="icon-button"
                aria-label={article.archived ? "Move to Saved" : "Archive"}
                onClick={() => {
                  void actions.archive(article);
                  if (!article.archived) leave();
                }}
              >
                {article.archived ? (
                  <ArchiveRestore size={19} />
                ) : (
                  <Archive size={19} />
                )}
              </button>
            </Tip>
          )}
        </>
      )}
      <ArticleMenu
        article={article}
        onRemoved={leave}
        trigger={
          <button type="button" className="icon-button" aria-label="More">
            <MoreHorizontal size={19} />
          </button>
        }
      />
      {done && (
        <Tip
          label={desk?.next ? "Archive, and open the next" : "Archive"}
          keys="E"
        >
          <button
            type="button"
            className="done-button"
            onClick={() => {
              void actions.archive(article);
              leave();
            }}
          >
            <Check size={15} strokeWidth={2.4} />
            Done
          </button>
        </Tip>
      )}
    </div>
  );
}

/**
 * Font, size, spacing, width and theme, as in the Settings page. On a phone
 * it is a sheet that leaves the page in view, undimmed, so each change shows
 * as it is made; it rests at half height with size, font and theme, and
 * drags up to the rest.
 */
function TypePanel() {
  const compact = useCompact();
  const [open, setOpen] = useState(false);
  const trigger = (
    <button
      type="button"
      className="icon-button"
      aria-label="Text and theme"
      onClick={compact ? () => setOpen(true) : undefined}
    >
      <ALargeSmall size={20} />
    </button>
  );
  if (compact)
    return (
      <>
        {trigger}
        <Sheet
          isOpen={open}
          onOpenChange={setOpen}
          title="Text and theme"
          dim={false}
          snapPoints={["min(46dvh, 100%)"]}
        >
          <div className="type-panel">
            <TextControls
              fields={[
                "size",
                "font",
                "theme",
                "appearance",
                "spacing",
                "width",
                "align",
              ]}
            />
            <Link className="panel-link" to="/settings">
              All settings
            </Link>
          </div>
        </Sheet>
      </>
    );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tip label="Text and theme" keys="− +">
        <Popover.Trigger render={trigger} />
      </Tip>
      <Popover.Portal>
        <Popover.Positioner className="popup-layer" sideOffset={8} align="end">
          <Popover.Popup className="menu type-panel">
            <ReadingControls />
            <AppearanceControls />
            <Link className="panel-link" to="/settings">
              All settings
            </Link>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Reopening an article returns to the same place, in this browser. */
function useReadingPosition(id: string, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const saved = readPosition(id);
    const height = () =>
      document.documentElement.scrollHeight - window.innerHeight;
    if (saved > 0.02 && saved < 0.98)
      window.scrollTo({ top: saved * height() });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      const max = height();
      if (max > 0) savePosition(id, window.scrollY / max);
    };
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [id, ready]);
}
