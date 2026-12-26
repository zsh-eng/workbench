import { icons } from "./icons";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import kindleIcon from "./kindle.png";
import { duration, type Book } from "./snapshot";

type PositionSeries = {
  source: "Libby" | "Play Books" | "Readest";
  edition?: string;
  format: "ebook" | "audiobook" | "page";
  marks: { date: string; position?: number }[];
};
const format = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const percent = new Intl.NumberFormat("en-GB", {
  style: "percent",
  maximumFractionDigits: 1,
});

function MarkPositions({ source, format: unit, marks, edition }: PositionSeries) {
  const [selected, setSelected] = useState<string>();
  const groups = new Map<string, number[]>();
  for (const m of marks) {
    if (m.position === undefined) continue;
    const points = groups.get(m.date) ?? [];
    points.push(m.position);
    groups.set(m.date, points);
  }
  const days = [...groups.keys()].sort();
  if (!days.length) return null;
  const index = selected && groups.has(selected) ? days.indexOf(selected) : days.length - 1;
  const date = days[index];
  const positions = groups.get(date)!;
  const pages = unit === "page";
  const render = pages ? String : percent.format;
  const low = render(Math.min(...positions));
  const high = render(Math.max(...positions));
  // Pages are scaled to the observed range, never a completion percentage.
  const bounds = pages ? [...groups.values()].flat() : [0, 1];
  const min = Math.min(...bounds);
  const spanY = Math.max(...bounds) - min;
  const y = (p: number) => (spanY ? (p - min) / spanY : 0.5);
  const first = Date.parse(days[0]);
  const span = Date.parse(days[days.length - 1]) - first;
  const x = (day: string) => (span ? (Date.parse(day) - first) / span : 0.5);
  const value =
    format.format(Date.parse(date)) +
    " · " +
    (pages ? (low === high ? "p. " : "pp. ") : "") +
    (low === high ? low : low + "–" + high);
  return (
    <section className="jr-positions" aria-label={source + " " + unit + " positions"}>
      <div className="jr-position-head">
        <div>
          <small>
            <img className="mr-1 inline-block size-4 rounded" src={icons[source]} alt="" /> {source}{" "}
            · {pages ? "Marked pages" : unit === "ebook" ? "Ebook marks" : "Audiobook marks"}
            {edition && " · " + edition}
          </small>
          <div aria-live="polite">{value}</div>
        </div>
        {days.length > 1 && (
          <div className="flex">
            <button
              aria-label="Earlier marked day"
              disabled={!index}
              onClick={() => setSelected(days[index - 1])}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              aria-label="Later marked day"
              disabled={index === days.length - 1}
              onClick={() => setSelected(days[index + 1])}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </div>
      {days.length > 1 && (
        <>
          <div
            className="jr-plot"
            role="slider"
            tabIndex={0}
            aria-label="Marked day"
            aria-valuemin={1}
            aria-valuemax={days.length}
            aria-valuenow={index + 1}
            aria-valuetext={value}
            onKeyDown={(e) => {
              const actions: Record<string, number> = {
                Home: 0,
                End: days.length - 1,
                ArrowRight: index + 1,
                ArrowUp: index + 1,
                ArrowLeft: index - 1,
                ArrowDown: index - 1,
              };
              if (!Object.hasOwn(actions, e.key)) return;
              e.preventDefault();
              setSelected(days[actions[e.key]] ?? date);
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const at = (e.clientX - rect.left) / rect.width;
              setSelected(
                days.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a)),
              );
            }}
          >
            {days.map((day) => (
              <div
                key={day}
                aria-hidden="true"
                style={{ left: x(day) * 100 + "%" }}
                data-current={date === day}
              >
                {groups.get(day)!.map((p, i) => (
                  <i key={i} style={{ bottom: y(p) * 100 + "%" }} />
                ))}
              </div>
            ))}
          </div>
          <div className="flex justify-between">
            <small>{format.format(first)}</small>
            <small>{format.format(first + span)}</small>
          </div>
        </>
      )}
    </section>
  );
}

export function ReadingEvidence({ book }: { book: Book }) {
  const pages = new Map<string, PositionSeries["marks"]>();
  for (const m of book.marks) {
    if (m.source !== "Play Books" || m.page === undefined) continue;
    const edition = m.edition ?? "";
    const series = pages.get(edition) ?? [];
    series.push({ date: m.date, position: m.page });
    pages.set(edition, series);
  }
  const readest = book.marks.flatMap((m) =>
    m.source === "Readest" && m.page !== undefined ? [{ date: m.date, position: m.page }] : [],
  );
  const { timers = [], lookups } = book.kindle ?? {};
  return (
    <>
      {timers.map(({ milliseconds, words, lastPositionDate }, i) => (
        <div className="jr-event" key={i}>
          <span className="jr-icons">
            <img src={kindleIcon} alt="Kindle" />
          </span>
          <div>
            Kindle device total{timers.length > 1 ? " · Copy " + (i + 1) : ""}
            <small>
              {words.toLocaleString()} measured words
              {milliseconds >= 3600000 && words > 0
                ? " · " + Math.round((words * 60000) / milliseconds).toLocaleString() + " wpm"
                : ""}
            </small>
            {lastPositionDate && (
              <small>Position saved {format.format(Date.parse(lastPositionDate))}</small>
            )}
          </div>
          <span>{duration(milliseconds / 60000)}</span>
        </div>
      ))}
      {lookups !== undefined && (
        <small className="jr-lookups">
          {lookups.toLocaleString()} Kindle dictionary {lookups === 1 ? "lookup" : "lookups"}
        </small>
      )}
      {[...pages].map(([edition, marks]) => (
        <MarkPositions
          key={"play-" + edition}
          source="Play Books"
          format="page"
          marks={marks}
          edition={edition}
        />
      ))}
      {readest.length > 0 && <MarkPositions source="Readest" format="page" marks={readest} />}
      {book.libby?.map((edition, i) => (
        <MarkPositions key={i} source="Libby" format={edition.format} marks={edition.marks} />
      ))}
    </>
  );
}
