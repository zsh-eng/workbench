import { useRef, useState } from "react";
import { Bookmark, Check } from "lucide-react";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import { articleText } from "../text";
import { useSession, useArticles, useDerived, reportError } from "../state";
import { saveLink } from "../links";
import { setOutcome } from "../shelfSync";
import { type Article } from "../articles";
import { positions, useReadingPosition } from "../position";
import { useReadingClock } from "../reading";
import { useAnnotations } from "../Passages";
import { saveAnnotation, editAnnotation } from "../annotations";
import { Study } from "../typography/Study";
import { useSwipeHome } from "../typography/mobileNavigation";
import type { Position } from "../place";
import { Newsstand, StorySource } from "./Newsstand";
import { publishers, type Publisher, type Issue, type Story } from "./model";

function Track({ story, finding }: { story: Story; finding: boolean }) {
  const session = useSession();
  useReadingPosition(story.id, true, { finding });
  useReadingClock(session, story.url, true);
  return null;
}
export function Magazines({
  issues,
  home,
  opening,
}: {
  opening: boolean;
  issues: Issue[];
  home: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const session = useSession();
  const library = useArticles();
  const places = useDerived(session.reading, positions);
  const annotations = useAnnotations();
  const saved = new Set(
    library.filter((a) => a.saved && !a.archived).map((a) => a.id),
  );
  const issue = issues.find((i) => i.id === params.get("issue"));
  const archive = issues.find(
    (i) =>
      i.publisher === params.get("archive") &&
      (!issue || issue.publisher === i.publisher),
  )?.publisher;
  const story = issue?.stories.find((s) => s.id === params.get("story"));
  const lookup = useRef<Position | null>(null);
  const [query, setQuery] = useState<string>();
  const [scroll, setScroll] = useState(() => new Map<string, number>());
  const page = issue?.id ?? archive ?? "";
  const parent = location.state?.magazineParent as string | undefined;
  const previousIssue =
    story && parent && !new URLSearchParams(parent).get("issue")
      ? undefined
      : issue;
  const go = (
    i?: Issue,
    s?: Story,
    collection: Publisher | undefined = archive,
  ) =>
    void setParams(
      {
        view: "magazines",
        ...(collection && { archive: collection }),
        ...(i && { issue: i.id }),
        ...(s && { story: s.id }),
      },
      { state: { magazineParent: location.search }, preventScrollReset: true },
    );
  const back = () => {
    if (location.state?.magazineParent) void navigate(-1);
    else
      void setParams(
        {
          view: "magazines",
          ...(archive && issue && { archive }),
          ...(story && issue && { issue: issue.id }),
        },
        { replace: true },
      );
  };
  const preview = useSwipeHome(
    !opening && story?.copy ? story.id : undefined,
    back,
  );
  const working = useRef(new Set<string>());
  async function save(s: Story) {
    if (saved.has(s.id) || working.current.has(s.id)) return;
    working.current.add(s.id);
    try {
      const existing = library.find((a) => a.id === s.id);
      if (existing?.archived) {
        await setOutcome(session, s.id, "saved");
      } else await saveLink(session, s.url, library, s.title);
    } catch (e) {
      reportError(e);
    } finally {
      working.current.delete(s.id);
    }
  }
  const contents = (
    <Newsstand
      archive={archive}
      backLabel={
        issue && archive
          ? publishers[archive].name
          : archive &&
              !issue &&
              parent &&
              new URLSearchParams(parent).get("issue")
            ? "Contents"
            : "Magazines"
      }
      openArchive={(pub) => go(undefined, undefined, pub)}
      query={query}
      setQuery={setQuery}
      key={page}
      issues={issues}
      issue={previousIssue}
      home={home}
      saved={saved}
      openIssue={(i) => (i ? go(i) : back())}
      openStory={go}
      save={(s) => void save(s)}
      progress={(id) => places.get(id)?.progress ?? 0}
      remember={(y) => setScroll((prev) => new Map(prev).set(page, y))}
      restore={preview ? undefined : scroll.get(page)}
    />
  );
  if (!story) return contents;
  if (opening)
    return (
      <p className="quiet-page" role="status">
        Finding your place…
      </p>
    );
  const kept = saved.has(story.id);
  const button = (
    <button
      aria-label={kept ? "In Inbox" : "Save to Inbox"}
      disabled={kept}
      onClick={() => void save(story)}
    >
      {kept ? <Check size={19} /> : <Bookmark size={19} />}
    </button>
  );
  if (!story.copy)
    return <StorySource story={story} back={back} save={button} />;
  const article: Article = {
    host: new URL(story.url).hostname,
    subtitle: "",
    tags: [],
    archived: false,
    saved: kept,
    favourite: false,
    read: false,
    ...story,
  };
  return (
    <>
      <Study
        key={story.id}
        scope={session.account.userId}
        articles={[{ ...story, byline: story.byline || story.copy.byline }]}
        read={async () => {
          const result = await articleText(session, article);
          if (!result || "error" in result) throw Error("Copy unavailable");
          return result.html;
        }}
        library={{
          back,
          backLabel: "Contents",
          lookup,
          place: places.get(story.id),
          actions: () => button,
          after: null,
          tracking: (finding) => <Track story={story} finding={finding} />,
          marks: {
            annotations: annotations.filter(
              (a) => a.articleURL === story.url && a.quote,
            ),
            save: (item) => saveAnnotation(session, item),
            edit: (item, fields) => editAnnotation(session, item, fields),
          },
        }}
      />
      {preview && (
        <div className="shelf-underlay" inert>
          <div
            className="shelf-scroll"
            ref={(el) => {
              if (el) el.scrollTop = scroll.get(previousIssue?.id ?? "") ?? 0;
            }}
          >
            {contents}
          </div>
        </div>
      )}
    </>
  );
}
