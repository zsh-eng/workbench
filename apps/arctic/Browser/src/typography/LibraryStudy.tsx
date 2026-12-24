import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  Link,
  useMatch,
  useLocation,
  Navigate,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { editLibrary, edits, sortFolder } from "../articles";
import { saveAnnotation, editAnnotation } from "../annotations";
import { useAnnotations } from "../Passages";
import { cleanByline } from "../content";
import {
  useArticles,
  useCopiesRestored,
  useDerived,
  useSession,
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
  resume,
}: {
  id: string;
  url: string;
  finished: boolean;
  passage: boolean;
  resume?: Position;
}) {
  const session = useSession();
  useReadingPosition(id, true, { startOver: finished, passage, resume });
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
  const shelf = !!useMatch("/shelf");
  const copiesReady = useCopiesRestored();
  const opening = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.openingJournal,
  );
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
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
  usePageTitle(active?.title ?? (shelf ? "Reading shelf" : "Typography"));
  const read = async (id: string) => {
    const article = library.find((a) => a.id === id)!;
    const text = await articleText(session, article);
    if (!text || "error" in text) throw new Error("Missing copy");
    return text.html;
  };
  if (shelf) sortFolder(articles, "saved");
  const samples = articles.map(({ id, title, url, copy, tags }) => ({
    id,
    title,
    url,
    byline: cleanByline(copy?.byline),
    tags,
    words: copy?.words ?? 0,
    place: places.get(id),
  }));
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
    if (copiesReady || !navigator.onLine)
      return (
        <Navigate
          replace
          to={"/read/" + active.id}
          state={{ from: "/shelf" }}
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
        pending,
        ids: queueIds(articles, records),
        records,
        decisions,
        home: (
          <Link
            className="shelf-home"
            to="/"
            aria-label="Back to library"
            title="Back to library"
          >
            <ArrowLeft size={19} />
          </Link>
        ),
        marks: {
          annotations: marks,
          save: (item) => saveAnnotation(session, item),
          edit: (item, fields) => editAnnotation(session, item, fields),
        },
        tracking: (resume) =>
          active && (
            <Tracking
              key={active.id}
              id={active.id}
              url={active.url}
              resume={resume}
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
      navigate={(id, replace, passage) => {
        if (
          id &&
          id !== "settings" &&
          !articles.find((a) => a.id === id)?.copy
        ) {
          void navigate("/read/" + id, { state: { from: "/shelf", passage } });
          return;
        }
        void setParams(id ? { article: id } : {}, {
          state: passage ? { passage } : null,
          preventScrollReset: true,
          replace,
        });
      }}
    />
  );
}
