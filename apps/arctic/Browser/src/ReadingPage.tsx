import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { duration, readingSessions, readingStats } from "./reading";
import { useArticles, useDerived, useSession } from "./state";

/** Reading time from every device, as the phone's Reading stats show it. */
export function ReadingPage() {
  const sessions = useDerived(useSession().reading, readingSessions);
  const articles = useArticles();
  const stats = useMemo(() => readingStats(sessions), [sessions]);
  const [selected, setSelected] = useState(6);
  const day = stats.days[selected]!;
  const most = Math.max(...stats.days.map((item) => item.seconds));
  const byURL = useMemo(
    () => new Map(articles.map((article) => [article.url, article])),
    [articles],
  );
  return (
    <>
      <section className="week preference-section" aria-label="Last 7 days">
        <h2>Last 7 days</h2>
        <div className="week-total">{duration(stats.week)}</div>
        <div className="days">
          {stats.days.map((item, index) => (
            <button
              key={item.date.getTime()}
              type="button"
              className="day"
              aria-pressed={index === selected}
              aria-label={`${item.date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}: ${duration(item.seconds)}`}
              onClick={() => setSelected(index)}
            >
              <span
                className="day-bar"
                data-empty={item.seconds === 0 || undefined}
                style={{
                  height:
                    item.seconds > 0 && most > 0
                      ? `${24 + (72 * item.seconds) / most}px`
                      : undefined,
                }}
              />
              <span className="day-name">
                {item.date.toLocaleDateString(undefined, {
                  weekday: "narrow",
                })}
              </span>
            </button>
          ))}
        </div>
        <div className="day-detail" aria-live="polite">
          {day.date.toLocaleDateString(undefined, { weekday: "long" })} ·{" "}
          <strong>{duration(day.seconds)}</strong>
        </div>
      </section>

      <dl className="metrics">
        <div>
          <dt>Today</dt>
          <dd>{duration(stats.days[6]!.seconds)}</dd>
        </div>
        <div>
          <dt>Articles</dt>
          <dd>{stats.articles}</dd>
        </div>
        <div>
          <dt>All time</dt>
          <dd>{duration(stats.total)}</dd>
        </div>
      </dl>

      {stats.byArticle.length > 0 ? (
        <section className="preference-section">
          <h2>This week</h2>
          <ul className="rows read-rows">
            {stats.byArticle.slice(0, 20).map(([url, seconds]) => {
              const article = byURL.get(url);
              return (
                <li key={url}>
                  {article ? (
                    <Link
                      to={`/read/${article.id}`}
                      state={{ from: "/reading" }}
                    >
                      {article.title}
                    </Link>
                  ) : (
                    <span>{url}</span>
                  )}
                  <span>{duration(seconds)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="quiet-note">Make time for a good read.</p>
      )}
      <p className="footnote">
        Reading time includes activity on all devices and pauses after three
        minutes of inactivity. Visits under 20 seconds count only when part of a
        longer visit. An article counts after a minute of reading in the past
        seven days.
      </p>
    </>
  );
}
