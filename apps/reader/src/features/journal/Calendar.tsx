import { useViewParams } from "@/hooks/use-view-params";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLayoutEffect } from "react";
import { Cover, Icons, monthName } from "./Parts";
import { entryFor, type Month } from "./months";
import type { Book } from "./snapshot";

type Props = {
  months: Month[];
  start: string;
  suggest: (id?: string) => void;
  jump: (index: number) => void;
  open: (book: Book) => void;
  close: () => void;
};
export function Calendar({ months, start, open, jump, close, suggest }: Props) {
  const { params, update } = useViewParams();
  const day = params.get("calendar") ?? "";
  const month = day.slice(0, 7) || start;
  const index = Math.max(
    0,
    months.findIndex((m) => m.key === month),
  );
  const { key, entries } = months[index];
  function change(i: number) {
    update({ calendar: months[i].key, book: null, passages: null, show: null });
  }
  const first = new Date(key + "-01T12:00");
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const selected =
    day.startsWith(key) && entries.some((e) => e.book.active.includes(day)) ? day : entries[0].when;
  const active = (date: string) => entries.filter((e) => e.book.active.includes(date));
  const firstBook = active(selected)[0]?.book.id;
  useLayoutEffect(() => suggest(firstBook), [firstBook, suggest]);
  return (
    <section
      className="jr-pane jr-calendar"
      aria-label="Calendar"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="jr-pane-head">
        <strong>Calendar</strong>
        <button autoFocus onClick={close} aria-label="Close calendar">
          <X size={19} />
        </button>
      </div>
      <div className="jr-list" key={key}>
        <div className="jr-change">
          <label>
            {monthName(key)} <ChevronDown size={15} />
            <select
              aria-label="Month"
              value={index}
              onChange={(e) => change(Number(e.target.value))}
            >
              {months.map((m, i) => (
                <option key={m.key} value={i}>
                  {monthName(m.key)}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={index === months.length - 1}
            aria-label="Previous active month"
            onClick={() => change(index + 1)}
          >
            <ChevronLeft size={19} />
          </button>
          <button
            disabled={!index}
            aria-label="Next active month"
            onClick={() => change(index - 1)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
        <div className="jr-week">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <small key={d}>{d}</small>
          ))}
          {Array.from({ length }, (_, i) => {
            const date = key + "-" + String(i + 1).padStart(2, "0");
            const items = active(date);
            const read = items.find(
              ({ book: { days } }) =>
                days.Readest.includes(date) ||
                days.Libby.includes(date) ||
                days.Reader.includes(date) ||
                days.Kindle.includes(date) ||
                days["Play Books"].includes(date),
            );
            const cover = read?.book.cover;
            return (
              <button
                key={date}
                aria-label={date}
                aria-pressed={date === selected}
                disabled={!items.length}
                style={{ gridColumnStart: i === 0 ? ((first.getDay() + 6) % 7) + 1 : undefined }}
                data-cover={!!cover}
                onClick={() => update({ calendar: date, book: null, passages: null, show: null })}
              >
                {cover && <img alt="" src={cover} />}
                <span>{i + 1}</span>
                {!!items.length && !read && (
                  <Icons list={[items[0].book.days.NLB.includes(date) ? "NLB" : "Goodreads"]} />
                )}
              </button>
            );
          })}
        </div>
        {active(key).length > 0 && (
          <button
            className="jr-unknown-day"
            aria-pressed={selected === key}
            onClick={() => update({ calendar: key, book: null, passages: null, show: null })}
          >
            Day unknown ({active(key).length})
          </button>
        )}
        <h3>
          {selected.length === 7
            ? monthName(selected) + " · Day unknown"
            : new Date(selected + "T12:00").toLocaleDateString("en-GB", {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
        </h3>
        {active(selected).map(({ book }) => {
          const { label, icons } = entryFor(book, selected, selected);
          return (
            <button data-press="ink" className="jr-item" key={book.id} onClick={() => open(book)}>
              <Cover book={book} />
              <span className="jr-info">
                <strong>{book.title}</strong>
                <span className="jr-caption">
                  <Icons list={icons} />
                  {label}
                </span>
              </span>
              <ChevronRight size={16} />
            </button>
          );
        })}
      </div>
      <button className="jr-jump" onClick={() => jump(index)}>
        <span>
          {entries.slice(0, 3).map((e) => (
            <Cover key={e.book.id} book={e.book} />
          ))}
        </span>
        View {monthName(key)} in Journal <ChevronRight size={17} />
      </button>
    </section>
  );
}
