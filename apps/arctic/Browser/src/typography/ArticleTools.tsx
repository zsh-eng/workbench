import { ArrowUpRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { formatPublishedDate } from "@workbench/arctic-links";
import { readingVisits } from "@workbench/activity-time";
import { minutes, type Article } from "../articles";
import { useDesk } from "../Desk";
import { useCopiesRestored, useDerived, useSession } from "../state";
import { isCover, readyText } from "../text";
import { fetchTextNow, useTextFetch } from "../fetch-text";
import { duration, readingSessions } from "../reading";
import { useActions } from "../ui";
import { typing } from "../Palette";

export function ReaderKeys({
  article,
  step,
  back,
}: {
  article: Article;
  step: (by: 1 | -1) => boolean;
  back: () => void;
}) {
  const desk = useDesk();
  const actions = useActions();
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event) ||
        document.querySelector(
          "dialog[open],.detent-sheet-overlay,[data-arctic-stream-notebook],.menu,.study-menu,.passage-bar,.arctic-island,.article-find",
        )
      )
        return;
      const key = event.key.toLowerCase();
      if (key === "escape") back();
      else if (!desk && (key === "j" || key === "k" || key === "n"))
        step(key === "k" ? -1 : 1);
      else if (key === "f" && article.saved) void actions.favourite(article);
      else if (key === "e" && article.saved) {
        void actions.archive(article);
        if (!article.archived) {
          if (desk) desk.afterLeave();
          else if (!step(1)) back();
        }
      } else if (key === "n" && desk?.next) desk.step(1);
      else if (key === "o")
        window.open(article.url, "_blank", "noopener,noreferrer");
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [article, back, desk, actions, step]);
  return null;
}

export function ArticleDetails({ article }: { article: Article }) {
  const published = formatPublishedDate(article.copy?.published);
  return (
    <div className="reader-details">
      {published && <div>Published {published}</div>}
      {article.copy && <div>{minutes(article.copy.words)} min read</div>}
      {article.savedAt && (
        <div>
          Saved{" "}
          {new Date(article.savedAt).toLocaleDateString(undefined, {
            dateStyle: "long",
          })}
        </div>
      )}
      <ReadFor url={article.url} />
    </div>
  );
}

export function ArticleOpening({
  article,
  body,
}: {
  article: Article;
  body: string;
}) {
  const [smallCover, setSmallCover] = useState(false);
  const text = readyText(article);
  const cover =
    article.image &&
    !smallCover &&
    text &&
    "html" in text &&
    text.withoutLead === undefined &&
    !text.suppressCover;
  return (
    <>
      {article.subtitle && !opensWith(body, article.subtitle) && (
        <p className="dek">{article.subtitle}</p>
      )}
      {cover && (
        <figure className="hero">
          <img
            data-lightbox=""
            tabIndex={0}
            role="button"
            aria-label="Enlarge cover"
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
    </>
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
  const [openedAt] = useState(Date.now);
  const sessions = useDerived(useSession().reading, readingSessions);
  const seconds = useMemo(
    () =>
      readingVisits(
        sessions.filter((visit) => visit.subject.id === url),
        openedAt,
      ).reduce((sum, visit) => sum + visit.activeMs, 0) / 1000,
    [sessions, url, openedAt],
  );
  if (seconds < 30) return null;
  return (
    <Link to="/reading" className="read-for">
      Read for {duration(seconds)}
    </Link>
  );
}

/**
 * An article without text. Opening it asks for the page's text at once; while
 * that runs, the page says so, and the text replaces this when it arrives.
 * A page that gave none says why, with the original a click away.
 */
export function Missing({ article }: { article: Article }) {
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
        <Link
          className="button quiet"
          state={{ fromArticle: true }}
          to={`/copies?article=${article.id}`}
        >
          Keep a copy
        </Link>
      </div>
    </div>
  );
}
