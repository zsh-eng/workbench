import { Copies } from "../Copies";
import { ReadingPage } from "../ReadingPage";
import { issues as magazineIssues } from "../magazines/model";
import { Magazines } from "../magazines/Magazines";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  useMatch,
  useParams,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { editLibrary, edits, sortFolder } from "../articles";
import { saveAnnotation, editAnnotation } from "../annotations";
import { useAnnotations } from "../Passages";
import { cleanByline } from "../content";
import {
  useArticles,
  useCopiesRestored,
  useDerived,
  useSession,
  useLinksRestored,
  useSyncing,
  useRestoring,
  reportError,
} from "../state";
import type { Position } from "../place";
import { positions, useReadingPosition } from "../position";
import { useReadingClock } from "../reading";
import { queueIds, shelfRecords, outcome, setOutcome } from "../shelfSync";
import { articleText } from "../text";
import { useDesk } from "../Desk";
import {
  ArticleDetails,
  Missing,
  ReaderKeys,
  ArticleOpening,
} from "./ArticleTools";
import { Study } from "./Study";
import { Shelf } from "./Shelf";
import { useActions, usePageTitle } from "../ui";

function Tracking({
  id,
  url,
  finished,
  passage,
  finding,
  resume,
}: {
  id: string;
  url: string;
  finished: boolean;
  passage: boolean;
  finding: boolean;
  resume?: Position;
}) {
  const session = useSession();
  useReadingPosition(id, true, {
    startOver: finished,
    passage,
    resume,
    finding,
  });
  useReadingClock(session, url, true);
  return null;
}

export function Component() {
  const session = useSession();
  const shelf = !useMatch("/typography");
  const linksReady = useLinksRestored();
  const copiesReady = useCopiesRestored();
  const syncing = useSyncing();
  const waitingForCopies = !copiesReady && syncing && navigator.onLine;
  const opening = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.openingJournal,
  );
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const historyPage = !!useMatch("/history");
  const copiesPage = !!useMatch("/copies");
  const readingPage = !!useMatch("/reading");
  const section = historyPage
    ? "History"
    : copiesPage
      ? "Article text"
      : readingPage
        ? "Reading time"
        : undefined;
  const notebook = !section && params.get("view") === "highlights";
  const { id } = useParams();
  const desk = useDesk();
  const actions = useActions();
  const location = useLocation();
  const { from, passage, tag, find } = (location.state ?? {}) as {
    from?: string;
    passage?: string;
    tag?: string;
    find?: { query: string; sensitive: boolean };
  };
  const current = section ? "" : (id ?? params.get("article") ?? "");
  const back = () => {
    if (from && location.key !== "default") void navigate(-1);
    else void navigate(from ?? "/");
  };
  const restoring = useRestoring();
  const places = useDerived(session.reading, positions);
  const records = useDerived(session.reading, shelfRecords);
  const editions = useDerived(session.copies, magazineIssues);
  const library = useArticles();
  const articles = library.filter((a) =>
    shelf ? a.saved || a.id === current : a.saved && a.copy,
  );
  const active = articles.find((a) => a.id === current);
  // Opening a link counts as a visit even before the text arrives.
  const visit = shelf ? active?.id : undefined;
  useEffect(() => {
    if (visit)
      void session.arctic
        .edit("library/" + visit, edits.visit())
        .then(() => session.syncSoon(5000), reportError);
  }, [session, visit]);
  const annotations = useAnnotations();

  const activeUrl = active?.url;
  const marks = useMemo(
    () => annotations.filter((a) => a.articleURL === activeUrl && a.quote),
    [annotations, activeUrl],
  );
  usePageTitle(
    active?.title ??
      section ??
      (current === "settings"
        ? "Settings"
        : notebook
          ? "Highlights"
          : shelf
            ? "Reading shelf"
            : "Typography"),
  );
  const read = async (id: string) => {
    const article = library.find((a) => a.id === id)!;
    const text = await articleText(session, article);
    if (!text || "error" in text) throw new Error("Missing copy");
    return text.html;
  };
  // Existing bookmarks seed the same view and filters as the shelf controls.
  const view = params.get("view");
  const folder = view === "kept" || view === "archived" ? view : undefined;
  const query = section ? undefined : params.get("q") || undefined;
  const topic = section ? undefined : params.get("topic") || undefined;
  const bookmark = {
    ...(query && { q: query }),
    ...(topic && { topic }),
    ...(folder && { view: folder }),
  };
  if (shelf) sortFolder(articles, "saved");
  const samples = articles.map(
    ({ id, title, subtitle, url, copy, tags, image, favicon }) => ({
      subtitle,
      image,
      favicon,
      id,
      title,
      url,
      byline: cleanByline(copy?.byline),
      tags,
      words: copy?.words ?? 0,
      place: places.get(id),
    }),
  );
  if (!shelf)
    return samples.length ? (
      <Study scope={session.account.userId} articles={samples} read={read} />
    ) : (
      <p className="quiet-page">No saved articles with text yet.</p>
    );
  // The bookmarklet has its own popup and message exchange, without navigation.
  if (copiesPage && params.has("receive")) return <Copies />;
  if (restoring && historyPage && !library.length)
    return (
      <p className="quiet-page" role="status">
        Opening library…
      </p>
    );
  // Keep Shelf mounted during first sync so opening a result preserves search.
  let pending: string | undefined;
  if (active && opening && navigator.onLine) pending = "Finding your place…";
  else if (active && !active.copy && waitingForCopies)
    pending = "Opening article…";
  if (id && !active)
    return (
      <div className="quiet-page">
        <button className="button" onClick={back}>
          Back to library
        </button>
        <p role="status">
          {syncing || restoring
            ? "Opening the article…"
            : "This article is not in your library."}
        </p>
      </div>
    );
  const decisions = Object.fromEntries(
    articles.map((a) => [
      a.id,
      { status: outcome(a, records.get(a.id)), kept: a.favourite },
    ]),
  );
  const onMagazines =
    !section && !current && params.get("view") === "magazines";
  const home = () => void setParams({});
  const magazines = editions.length
    ? {
        open: () =>
          id || section
            ? void navigate("/shelf?view=magazines")
            : void setParams({ view: "magazines" }),
        view: onMagazines ? (
          <Magazines
            issues={editions}
            home={home}
            opening={opening && navigator.onLine}
          />
        ) : null,
      }
    : undefined;
  return (
    <Shelf
      magazines={magazines}
      key={session.account.userId}
      articles={samples}
      annotations={annotations}
      sources={library}
      read={read}
      scope={session.account.userId}
      account={{
        session,
        library,
        folder,
        query,
        linksReady,
        clearBookmark:
          folder || query || topic
            ? (keepFolder) =>
                void setParams(keepFolder && folder ? { view: folder } : {}, {
                  replace: true,
                  preventScrollReset: true,
                })
            : undefined,
        restoring: restoring && (syncing || !library.length),
        copiesReady,
        archive: (id) => {
          const article = library.find((a) => a.id === id);
          if (article && !article.archived) void actions.archive(article);
        },
        remove: (id) => {
          const article = library.find((a) => a.id === id);
          if (article) void actions.remove(article);
        },
        pending,
        section: section
          ? {
              title: section,
              content: copiesPage ? (
                <Copies />
              ) : readingPage ? (
                <ReadingPage />
              ) : null,
              backLabel: location.state?.fromSettings
                ? "Back to settings"
                : location.state?.fromArticle
                  ? "Back to article"
                  : "Back to library",
              back: () =>
                location.state?.fromSettings || location.state?.fromArticle
                  ? void navigate(-1)
                  : void navigate("/"),
            }
          : undefined,
        topic,
        tag,
        find,
        returnToArticle:
          copiesPage && location.state?.fromArticle
            ? () => void navigate(-1)
            : current === "settings" && from?.startsWith("/read/")
              ? back
              : undefined,
        findOnShelf: id
          ? (query, sensitive) =>
              void navigate("/shelf", { state: { find: { query, sensitive } } })
          : undefined,
        reader: active && {
          article: active,
          missing: !active.copy ? <Missing article={active} /> : undefined,
          opening: (body) => <ArticleOpening article={active} body={body} />,
          details: <ArticleDetails article={active} />,
          save: active.saved ? undefined : () => void actions.save(active),
          remove: () => {
            void actions.remove(active);
            if (desk) desk.afterLeave();
            else
              void setParams(notebook ? { view: "highlights" } : bookmark, {
                replace: true,
              });
          },
          back: id ? back : undefined,
          home: id ? () => void navigate("/") : undefined,
          next: desk?.next,
          search: id
            ? (tag) => void navigate("/shelf", { state: { tag } })
            : undefined,
          // Leaving the route unmounts Shelf. Use the global Undo toast and
          // keep the original folder order for Finish & next.
          decide: desk
            ? async (status, advance) => {
                if (active.archived && status !== "saved") {
                  try {
                    await setOutcome(session, active.id, status);
                  } catch (error) {
                    reportError(error);
                    return;
                  }
                } else if (
                  !(await actions.archive(
                    active,
                    status === "finished" || status === "dnf"
                      ? status
                      : undefined,
                  ))
                )
                  return;
                if (advance) desk.step(1);
                else back();
              }
            : undefined,
          step: desk ? () => desk.step(1) : undefined,
          keys: (step) => (
            <ReaderKeys
              step={step}
              article={active}
              back={
                id
                  ? back
                  : () =>
                      void setParams(
                        notebook ? { view: "highlights" } : bookmark,
                      )
              }
            />
          ),
        },
        notebook,
        showNotebook: (show) =>
          void setParams(show ? { view: "highlights" } : {}, {
            replace: true,
            preventScrollReset: true,
          }),
        ids: queueIds(articles, records),
        records,
        decisions,
        marks: {
          annotations: marks,
          save: (item) => saveAnnotation(session, item),
          edit: (item, fields) => editAnnotation(session, item, fields),
        },
        tracking: (resume, finding) =>
          active && (
            <Tracking
              key={active.id}
              id={active.id}
              url={active.url}
              resume={resume}
              finding={finding}
              passage={!!passage}
              finished={decisions[active.id]?.status === "finished"}
            />
          ),
        favourite: async (id, kept) => {
          const article = articles.find((a) => a.id === id)!;
          await editLibrary(session.arctic, article, edits.favourite(kept));
          session.syncSoon();
        },
      }}
      current={current}
      passage={passage}
      navigate={(id, replace, passage, keepNotebook = notebook) => {
        if (section) {
          if (id === "settings" && location.state?.fromSettings)
            void navigate(-1);
          else if (id === "settings") void navigate("/shelf?article=settings");
          else if (id)
            void navigate("/read/" + id, {
              state: { from: location.pathname + location.search },
            });
          else void navigate("/");
          return;
        }
        if (desk) {
          if (!id) back();
          else if (id === "settings")
            void navigate("/shelf?article=settings", {
              state: { from: location.pathname },
            });
          else
            void navigate("/read/" + id, { replace, state: { from, passage } });
          return;
        }
        void setParams(
          {
            ...bookmark,
            ...(keepNotebook && { view: "highlights" }),
            ...(id && { article: id }),
          },
          {
            state: passage ? { passage } : null,
            preventScrollReset: true,
            replace,
          },
        );
      }}
    />
  );
}
