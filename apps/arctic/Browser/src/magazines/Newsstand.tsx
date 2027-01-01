import { CachedImage } from "../Cover";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { useStudyPreferences } from "../typography/Study";
import { SwipeRow } from "../Swipe";
import { ArcticMark } from "../typography/ArcticMark";
import { publishers, type Issue, type Story, type Publisher } from "./model";
import "./newsstand.css";

function Cover({ issue }: { issue: Issue }) {
  const [failed, fail] = useState(false);
  const name = publishers[issue.publisher].name;
  return (
    <div
      className="issue-cover"
      data-publication={issue.publisher}
      aria-hidden="true"
    >
      {issue.cover && !failed && (
        <CachedImage
          kind="magazine"
          loading="lazy"
          src={issue.cover}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => fail(true)}
        />
      )}
      {issue.publisher === "asterisk" && !failed && issue.cover && (
        <b className="asterisk-masthead">asterisk</b>
      )}
      {(!issue.cover || failed || issue.publisher === "works") && (
        <div className="issue-type">
          <b>{name}</b>
          <span>{issue.edition}</span>
        </div>
      )}
    </div>
  );
}

export function Newsstand({
  issues,
  archive,
  openArchive,
  backLabel,
  issue,
  saved,
  openIssue,
  openStory,
  save,
  home,
  restore,
  remember,
  progress,
  query,
  setQuery,
}: {
  issues: Issue[];
  archive?: Publisher;
  openArchive: (publisher: Publisher) => void;
  backLabel: string;
  issue?: Issue;
  saved: Set<string>;
  openIssue: (issue?: Issue) => void;
  openStory: (issue: Issue, s: Story) => void;
  save: (s: Story) => void;
  home: () => void;
  restore?: number;
  remember?: (y: number) => void;
  progress: (id: string) => number;
  query?: string;
  setQuery: (value?: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!document.documentElement.dataset.swipeHome)
      window.scrollTo(0, restore ?? 0);
  }, [restore]);
  const groups = new Map<Publisher, Issue[]>();
  for (const i of issues) {
    const group = groups.get(i.publisher);
    if (group) group.push(i);
    else groups.set(i.publisher, [i]);
  }
  const latest = [...groups.values()].map((group) => group[0]!);
  const editions = archive ? groups.get(archive)! : latest;
  function archiveLink(i: Issue) {
    const count = groups.get(i.publisher)!.length;
    if (count < 2) return null;
    return (
      <button
        className="all-issues"
        aria-label={`All ${count} issues of ${publishers[i.publisher].name}`}
        onClick={() => {
          remember?.(window.scrollY);
          if (archive) openIssue();
          else openArchive(i.publisher);
        }}
      >
        All {count} issues <ChevronRight size={14} />
      </button>
    );
  }
  const q = !archive && query?.trim().toLowerCase();
  const exact = issues.flatMap((i) =>
    i.stories.map((s, index) => ({ i, s, index })),
  );
  const matches = q
    ? exact.filter(({ s, i }) =>
        [
          publishers[i.publisher].name,
          s.title,
          s.byline,
          s.copy?.byline,
          i.edition,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : [];
  function row(i: Issue, s: Story, n: number, source?: string) {
    const kept = saved.has(s.id);
    const fraction = progress(s.id);
    const who = s.byline || s.copy?.byline;
    return (
      <li key={i.id + s.id}>
        <SwipeRow
          id={s.id}
          queued={false}
          bookmark
          disabled={kept}
          onQueue={() => save(s)}
        >
          <div className="issue-row">
            <span className="issue-num">{String(n + 1).padStart(2, "0")}</span>
            <button
              className="issue-title"
              onClick={() => {
                remember?.(window.scrollY);
                openStory(i, s);
              }}
            >
              {source && <small>{source}</small>}
              <strong>{s.title}</strong>
              <span>
                {[
                  who,
                  s.copy
                    ? Math.max(1, Math.round(s.copy.words / 240)) + " min"
                    : "Original",
                  fraction > 0 ? Math.round(fraction * 100) + "% read" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {!s.copy && <ArrowUpRight size={13} />}
              </span>
            </button>
            <button
              className="issue-save"
              aria-label={(kept ? "In Inbox · " : "Save to Inbox · ") + s.title}
              disabled={kept}
              onClick={() => save(s)}
            >
              {kept ? <Check size={19} /> : <Bookmark size={18} />}
            </button>
          </div>
        </SwipeRow>
      </li>
    );
  }
  const selection = latest
    .map((i) => ({
      i,
      index: i.stories.findIndex((s) => s.copy && !saved.has(s.id)),
    }))
    .filter(({ index }) => index >= 0);
  const { prefs } = useStudyPreferences();
  return (
    <main
      className="newsstand"
      data-palette={prefs.palette === "Original" ? "Arctic" : prefs.palette}
      data-colour={prefs.mode}
    >
      <div className="issue-tools">
        <button onClick={() => (issue || archive ? openIssue() : home())}>
          <ChevronLeft size={18} />
          {issue || archive ? (
            backLabel
          ) : (
            <>
              <ArcticMark /> Arctic
            </>
          )}
        </button>
        {issue ? (
          <a href={issue.url} target="_blank" rel="noreferrer">
            Original issue <ArrowUpRight size={16} />
          </a>
        ) : archive ? (
          <span className="archive-total">{editions.length} issues</span>
        ) : (
          <button
            aria-label={
              query === undefined ? "Search magazines" : "Close search"
            }
            onClick={() => {
              if (query === undefined) {
                setQuery("");
                requestAnimationFrame(() => field.current?.focus());
              } else setQuery(undefined);
            }}
          >
            {query === undefined ? <Search size={21} /> : <X size={20} />}
          </button>
        )}
      </div>
      {issue ? (
        <div className="issue-spread">
          <div className="issue-hero">
            <Cover issue={issue} />
            <div>
              <h1>{publishers[issue.publisher].name}</h1>
              <p>{issue.edition}</p>
              <small>
                {issue.stories.length} stories ·{" "}
                {issue.stories.filter((s) => saved.has(s.id)).length} saved
              </small>
              {archiveLink(issue)}
            </div>
          </div>
          <section>
            <h2>Contents</h2>
            <ol>{issue.stories.map((s, n) => row(issue, s, n))}</ol>
          </section>
        </div>
      ) : (
        <>
          <h1>{archive ? publishers[archive].name : "Magazines"}</h1>
          {!archive && query !== undefined && (
            <input
              ref={field}
              type="search"
              aria-label="Search all issues"
              placeholder="Search stories, authors and magazines"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {q ? (
            <section>
              <h2>
                {matches.length === 1 ? "1 story" : matches.length + " stories"}
              </h2>
              <ol>
                {matches.map(({ i, s, index }) =>
                  row(
                    i,
                    s,
                    index,
                    publishers[i.publisher].name + " · " + i.edition,
                  ),
                )}
              </ol>
            </section>
          ) : (
            <>
              <div className="issue-grid">
                {editions.map((i) => (
                  <div key={i.id}>
                    <button
                      className="issue-open"
                      onClick={() => {
                        remember?.(window.scrollY);
                        openIssue(i);
                      }}
                    >
                      <Cover issue={i} />
                      <strong>
                        {archive ? i.edition : publishers[i.publisher].name}
                      </strong>
                      <span>
                        {archive ? i.stories.length + " stories" : i.edition}
                      </span>
                    </button>
                    {!archive && archiveLink(i)}
                  </div>
                ))}
              </div>
              {!archive && !!selection.length && (
                <section>
                  <h2>From the issues</h2>
                  <ol>
                    {selection.map(({ i, index }) =>
                      row(
                        i,
                        i.stories[index]!,
                        index,
                        publishers[i.publisher].name,
                      ),
                    )}
                  </ol>
                </section>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}

export function StorySource({
  story,
  back,
  save,
}: {
  story: Story;
  back: () => void;
  save: ReactNode;
}) {
  const { prefs } = useStudyPreferences();
  useLayoutEffect(() => window.scrollTo(0, 0), [story.id]);
  return (
    <main
      className="newsstand"
      data-palette={prefs.palette === "Original" ? "Arctic" : prefs.palette}
      data-colour={prefs.mode}
    >
      <div className="issue-tools">
        <button onClick={back}>
          <ChevronLeft size={18} />
          Contents
        </button>
        {save}
      </div>
      <h1>{story.title}</h1>
      <p>{story.byline}</p>
      <a
        className="issue-original"
        target="_blank"
        rel="noreferrer"
        href={story.url}
      >
        Read at {new URL(story.url).hostname.replace(/^www\./, "")}{" "}
        <ArrowUpRight size={18} />
      </a>
    </main>
  );
}
