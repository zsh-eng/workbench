import { useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Info, X } from "lucide-react";
import type { ReviewDay } from "@/lib/db/review-stats";
import type { Period } from "@/components/stats/period";
import { studyDayDate } from "@/lib/study-day";
import { breakdown, duration, studyChart } from "./summary";
import clock from "./clock.webp";
import plant from "./plant.webp";
import cards from "./cards.webp";
import "./study-time.css";

const units: Period[] = ["Week", "Month", "Year"];
const images = { clock, plant, cards };

export function warmStudyIcons() {
  for (const src of Object.values(images)) {
    const icon = new Image();
    icon.decoding = "async";
    icon.src = src;
  }
}
// Reuse the formatters while a finger scrubs across the time chart.
function format(options: Intl.DateTimeFormatOptions) {
  const formatter = new Intl.DateTimeFormat("en-US", options);
  return (key: string) => formatter.format(studyDayDate(key));
}
const short = format({ month: "short", day: "numeric" });
const month = format({ month: "long", year: "numeric" });
const dayLabel = format({ weekday: "short", month: "short", day: "numeric" });
const narrowMonth = format({ month: "narrow" });
const shortMonth = format({ month: "short" });
const weekday = format({ weekday: "short" });
const scaleLabel = (ms: number) => (ms % 3600000 === 0 ? ms / 3600000 + "h" : duration(ms));
const countText = (n: number, noun: string) =>
  n.toLocaleString() + " " + noun + (n === 1 ? "" : "s");

// Each cell is a separate Three.js pose. Stop at rest after one short run.
function ObjectIcon({ name, replay }: { name: keyof typeof images; replay: string }) {
  const [play, setPlay] = useState(0);
  return (
    <span className={"st-icon st-" + name} aria-hidden="true">
      <img key={replay} alt="" onLoad={() => setPlay((p) => p + 1)} src={images[name]} hidden />
      <span
        key={play}
        className={play ? "st-play" : ""}
        style={{ backgroundImage: "url(" + images[name] + ")" }}
      />
    </span>
  );
}

function timeLabel(unit: Period, start: string, end: string) {
  if (unit === "Year") return start.slice(0, 4);
  if (unit === "Month") return month(start);
  return short(start) + " – " + short(end) + ", " + end.slice(0, 4);
}
export function StudyTime({ days, today }: { days: ReviewDay[]; today: string }) {
  const [unit, setUnit] = useState<Period>("Week");
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<number>();
  const [detail, setDetail] = useState<"reviews" | "new" | "time">();
  const touch = useRef<{ id: number; x: number; drag: boolean }>();
  const { start, range, columns, max } = useMemo(
    () => studyChart(days, today, unit, offset),
    [days, today, unit, offset],
  );
  const chosen = picked === undefined ? undefined : columns[picked];
  const stats = breakdown(chosen?.entries ?? range);
  const end = columns[columns.length - 1].date;
  const title = timeLabel(unit, start, end);
  const period = unit + offset;
  const label = (key: string) => (unit === "Year" ? month(key) : dayLabel(key));
  const move = (next: Period, n: number) => {
    setUnit(next);
    setOffset(n);
    setPicked(undefined);
    setDetail(undefined);
  };
  const drill = () => {
    if (!chosen) return;
    const months =
      (Number(today.slice(0, 4)) - Number(chosen.date.slice(0, 4))) * 12 +
      Number(today.slice(5, 7)) -
      Number(chosen.date.slice(5, 7));
    move("Month", months);
  };
  const toggle = (which: typeof detail) => setDetail(detail === which ? undefined : which);
  const longest = columns.reduce((best, c, i) => (c.ms > columns[best].ms ? i : best), 0);
  const peak = columns[longest];
  const avg = stats.active ? duration(stats.ms / stats.active) : "—";
  const [newCards, learning, review] = stats.rows;
  const heroTime = duration(stats.ms);
  const openTime = () => toggle("time");
  return (
    <div className="st-page">
      <section
        className="st-wrap"
        aria-label="Study time"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setDetail(undefined);
            setPicked(undefined);
          }
        }}
      >
        <header className="st-head">
          <h1>Study time</h1>
          <button
            aria-label="How study time works"
            aria-expanded={detail === "time"}
            onClick={openTime}
          >
            <Info size={20} />
          </button>
        </header>
        {detail === "time" && (
          <aside className="st-info">
            Spaced saves active time when you grade a card. Leaving the page pauses the timer. Gaps
            over three minutes are excluded. Each study day starts at 4 am.
          </aside>
        )}
        <div className="st-switch" role="group" aria-label="Time range">
          <span style={{ transform: "translateX(" + units.indexOf(unit) * 100 + "%)" }} />
          {units.map((u) => (
            <button key={u} aria-pressed={unit === u} onClick={() => move(u, 0)}>
              {u}
            </button>
          ))}
        </div>
        <div className="st-panel st-hero">
          <div className="st-nav">
            <button
              aria-label={"Previous " + unit.toLowerCase()}
              disabled={!days.length || start <= days[0].date}
              onClick={() => move(unit, offset + 1)}
            >
              <ChevronLeft size={21} />
            </button>
            {chosen ? (
              <button className="st-reset" onClick={() => setPicked(undefined)}>
                {label(chosen.date)} <X size={14} />
              </button>
            ) : (
              <span>{title}</span>
            )}
            <button
              aria-label={"Next " + unit.toLowerCase()}
              disabled={!offset}
              onClick={() => move(unit, offset - 1)}
            >
              <ChevronRight size={21} />
            </button>
          </div>
          <div className="st-total">
            <div aria-live="polite" aria-atomic="true">
              <strong className={heroTime.length >= 7 ? "st-long" : ""} key={period}>
                {heroTime.split(" ").map((v) => (
                  <span key={v}>
                    {v.slice(0, -1)}
                    <small>{v.slice(-1)}</small>
                  </span>
                ))}
              </strong>
              {chosen && unit === "Year" ? (
                <button className="st-drill" onClick={drill}>
                  Explore month <ChevronRight size={14} />
                </button>
              ) : (
                <p>
                  {!stats.total
                    ? "No reviews yet"
                    : chosen
                      ? countText(stats.total, "review")
                      : avg + " per study day"}
                </p>
              )}
            </div>
            <button className="st-clock-tap" aria-label="About this timer" onClick={openTime}>
              <ObjectIcon name="clock" replay={period + String(detail === "time")} />
            </button>
          </div>
          <div className="st-plot">
            {[max, max / 2, 0].map((n) => (
              <div key={n} className="st-guide" style={{ top: (1 - n / max) * 100 + "%" }}>
                <span>{n ? scaleLabel(n) : "0"}</span>
              </div>
            ))}
            <div
              className={"st-bars st-" + unit}
              role="group"
              aria-label={unit === "Year" ? "Time by month" : "Time by day"}
              onPointerDown={(e) => {
                if (e.isPrimary && e.button === 0)
                  touch.current = { id: e.pointerId, x: e.clientX, drag: false };
              }}
              onPointerCancel={() => {
                touch.current = undefined;
              }}
              onPointerMove={(e) => {
                const drag = touch.current;
                if (!drag || !e.buttons || e.pointerId !== drag.id) return;
                if (!drag.drag) {
                  if (Math.abs(e.clientX - drag.x) < 6) return;
                  drag.drag = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }
                const box = e.currentTarget.getBoundingClientRect();
                const n = Math.floor(((e.clientX - box.left) * columns.length) / box.width);
                setPicked(
                  Math.max(
                    0,
                    Math.min(
                      columns.findLastIndex((c) => c.date <= today),
                      n,
                    ),
                  ),
                );
              }}
            >
              {columns.map(({ date: key, ms }, i) => {
                const tick =
                  unit === "Month"
                    ? [1, 5, 10, 15, 20, 25, 30].includes(i + 1)
                      ? i + 1
                      : ""
                    : unit === "Year"
                      ? narrowMonth(key)
                      : weekday(key);
                return (
                  <button
                    key={i}
                    aria-pressed={i === picked}
                    aria-label={label(key) + ", " + duration(ms)}
                    className={picked !== undefined && i !== picked ? "st-muted" : ""}
                    disabled={key > today}
                    onClick={(e) => {
                      if (!e.detail || !touch.current?.drag)
                        setPicked(i === picked ? undefined : i);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                        const index = i + (e.key === "ArrowLeft" ? -1 : 1);
                        if (columns[index]?.date <= today) {
                          setPicked(index);
                          (e.currentTarget.parentElement?.children[index] as HTMLElement)?.focus();
                        }
                        e.preventDefault();
                      }
                    }}
                  >
                    <span className="st-column">
                      <span
                        className={"st-fill" + (ms ? "" : " st-zero")}
                        style={
                          {
                            height: ms ? Math.max(4, (ms / max) * 100) + "%" : "4px",
                            "--i": i,
                          } as CSSProperties
                        }
                      />
                    </span>
                    <span className="st-tick">{tick}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="st-caption">
            <span>
              {chosen && unit !== "Year"
                ? label(chosen.date)
                : countText(stats.active, "day") + " studied"}
            </span>
            {chosen ? (
              <span>
                {stats.total && stats.ms ? duration(stats.ms / stats.total) + " per review" : "—"}
              </span>
            ) : (
              peak.ms > 0 && (
                <button onClick={() => setPicked(longest)}>
                  Peak · {unit === "Year" ? shortMonth(peak.date) : short(peak.date)} ·{" "}
                  {duration(peak.ms)} <ChevronRight size={13} />
                </button>
              )
            )}
          </div>
        </div>
        <div className="st-pair">
          <button
            className="st-panel st-tile"
            aria-expanded={detail === "reviews"}
            onClick={() => toggle("reviews")}
          >
            <ObjectIcon name="cards" replay={period + String(detail === "reviews")} />
            <span>Reviews</span>
            <strong>{stats.total.toLocaleString()}</strong>
            <ChevronRight size={16} />
          </button>
          <button
            className="st-panel st-tile"
            aria-expanded={detail === "new"}
            onClick={() => toggle("new")}
          >
            <ObjectIcon name="plant" replay={period + String(detail === "new")} />
            <span>New cards</span>
            <strong>{stats.introduced.toLocaleString()}</strong>
            <ChevronRight size={16} />
          </button>
        </div>
        {detail === "reviews" && (
          <aside className="st-info">
            {stats.graded ? (
              <>
                You rated{" "}
                <b>
                  {stats.graded - stats.again} of {stats.graded}
                </b>{" "}
                attempts Hard, Good or Easy. You chose Again {stats.again}{" "}
                {stats.again === 1 ? "time" : "times"}.
              </>
            ) : (
              "No graded attempts in this period."
            )}
          </aside>
        )}
        {detail === "new" && (
          <aside className="st-info">
            {newCards.count ? (
              <>
                You spent <b>{duration(newCards.ms)}</b> seeing cards for the first time. Later
                attempts count toward learning or review.
              </>
            ) : (
              "No cards introduced in this period."
            )}
          </aside>
        )}
        <div className="st-panel st-split">
          <h2>Where your time went</h2>
          {stats.ms > 0 ? (
            <div className="st-track" aria-hidden="true">
              {stats.rows.map((row) => (
                <span
                  key={row.name}
                  style={{ background: row.color, width: (row.ms / stats.ms) * 100 + "%" }}
                />
              ))}
            </div>
          ) : (
            <p>No study time recorded.</p>
          )}
          {stats.rows.map((row) => (
            <div className="st-row" key={row.name}>
              <i style={{ background: row.color }} />
              <span>{row.name}</span>
              <small>{row.count ? countText(row.count, "review") : "—"}</small>
              <b>{duration(row.ms)}</b>
            </div>
          ))}
          {stats.ms > 0 && (
            <p>
              {learning.ms > review.ms
                ? "Learning includes cards you’re picking up again."
                : "Review time covers cards past the learning stage."}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
