import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  useMatch,
  useLocation,
  Navigate,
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
  useSyncing,
  useRestoring,
  reportError,
} from "../state";
import type { Position } from "../place";
import { positions, useReadingPosition } from "../position";
import { useReadingClock } from "../reading";
import { queueIds, shelfRecords, outcome } from "../shelfSync";
import { articleText } from "../text";
import { Study } from "./Study";
import { Shelf } from "./Shelf";
import { usePageTitle } from "../ui";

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
  useEffect(() => {
    void session.arctic
      .edit("library/" + id, edits.visit())
      .then(() => session.syncSoon(5000), reportError);
  }, [session, id]);
  return null;
}

export function Component() {
  const session = useSession();
  const shelf = !useMatch("/typography");
  const copiesReady = useCopiesRestored();
  const syncing = useSyncing();
  const waitingForCopies = !copiesReady && syncing && navigator.onLine;
  const opening = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.openingJournal,
  );
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const notebook = params.get("view") === "highlights";
  const current = params.get("article") ?? "";
  const restoring = useRestoring();
  const places = useDerived(session.reading, positions);
  const records = useDerived(session.reading, shelfRecords);
  const library = useArticles();
  const articles = library.filter((a) => a.saved && (shelf || a.copy));
  const active = articles.find((a) => a.id === current);
  const annotations = useAnnotations();
  const passage = (useLocation().state as { passage?: string } | null)?.passage;
  const marks = useMemo(
    () => annotations.filter((a) => a.articleURL === active?.url && a.quote),
    [annotations, active?.url],
  );
  usePageTitle(
    active?.title ??
      (notebook ? "Highlights" : shelf ? "Reading shelf" : "Typography"),
  );
  const read = async (id: string) => {
    const article = library.find((a) => a.id === id)!;
    const text = await articleText(session, article);
    if (!text || "error" in text) throw new Error("Missing copy");
    return text.html;
  };
  // Bookmarks created by the classic library include folder filters.
  if (shelf && (params.has("topic") || params.has("q")))
    return <Navigate replace to={"/library?" + params.toString()} />;
  if (shelf) sortFolder(articles, "saved");
  const samples = articles.map(
    ({ id, title, url, copy, tags, image, favicon }) => ({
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
  if (restoring && !articles.length)
    return (
      <p className="quiet-page" role="status">
        Opening library…
      </p>
    );
  // Keep Shelf mounted during first sync so opening a result preserves search.
  let pending: string | undefined;
  if (active && opening && navigator.onLine) pending = "Finding your place…";
  else if (active && !active.copy) {
    if (!waitingForCopies)
      return (
        <Navigate
          replace
          to={"/read/" + active.id}
          state={{
            from: notebook ? "/highlights" : "/shelf",
            passage: passage?.startsWith("note:") ? undefined : passage,
          }}
        />
      );
    pending = "Opening article…";
  }
  const decisions = Object.fromEntries(
    articles.map((a) => [
      a.id,
      { status: outcome(a, records.get(a.id)), kept: a.favourite },
    ]),
  );
  return (
    <Shelf
      key={session.account.userId}
      articles={samples}
      annotations={annotations}
      sources={library}
      read={read}
      scope={session.account.userId}
      account={{
        session,
        library,
        pending,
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
        // A link can arrive before its copy on a new device. Keep the
        // shelf and search mounted until we know whether it has text.
        const target = articles.find((a) => a.id === id);
        if (
          id &&
          id !== "settings" &&
          (!target || (!target.copy && !waitingForCopies))
        ) {
          void navigate("/read/" + id, {
            state: {
              from: notebook ? "/highlights" : "/shelf",
              passage: passage?.startsWith("note:") ? undefined : passage,
            },
          });
          return;
        }
        void setParams(
          {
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
