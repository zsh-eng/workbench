import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { Panel, Icon } from "./controls";
import { localDay, now } from "./model";
import type { Journal, Head } from "./store";
import { describe, type Kind } from "./stream";

const s = stylex.create({
  tools: { display: "flex", alignItems: "center", gap: 3 },
  picker: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    fontSize: 15,
    letterSpacing: "-.018em",
    fontWeight: 600,
    height: 32,
    borderRadius: 7,
    color: t.ink,
    paddingInline: 4,
    marginLeft: -4,
    minWidth: 0,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    ":focus-within": { boxShadow: "inset 0 0 0 1px var(--accent)" },
    "@media (pointer:coarse)": { height: 44, fontSize: 16 },
  },
  select: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    cursor: "pointer",
    opacity: 0,
    fontSize: 16,
  },
  year: { marginRight: "auto", color: t.muted, fontWeight: 510 },
  caret: { marginLeft: 4, flexShrink: 0 },
  text: { display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  body: { padding: "0 14px 12px", maxWidth: 416, marginInline: "auto" },
  week: { display: "grid", gridTemplateColumns: "repeat(7,minmax(0,1fr))" },
  weekday: {
    textAlign: "center",
    fontSize: d.small,
    fontWeight: 490,
    color: t.faint,
    lineHeight: "30px",
  },
  entry: {
    position: "relative",
    display: "grid",
    placeItems: "center",
    height: 39,
    borderRadius: 11,
    color: t.faint,
    fontSize: 14,
    fontWeight: 420,
    letterSpacing: "-.014em",
    fontVariantNumeric: "tabular-nums",
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    ":focus-visible": { outline: "1.5px solid var(--accent)", outlineOffset: -2 },
    "@media (pointer:coarse)": { height: 46, fontSize: 16 },
  },
  muted: { opacity: 0.52 },
  recorded: { color: t.ink, fontWeight: 590, cursor: "pointer" },
  selected: { backgroundColor: { default: t.chosen, ":hover": t.chosen }, color: t.ink },
  today: { color: t.accent, fontWeight: 640 },
  mark: {
    position: "absolute",
    bottom: 4,
    width: 4,
    height: 4,
    borderRadius: 10,
    backgroundColor: t.accent,
    "@media (pointer:coarse)": { bottom: 5 },
  },
  footer: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    borderTop: "1px solid var(--border)",
    marginTop: 11,
    paddingTop: 8,
    paddingLeft: 7,
    color: t.faint,
    fontSize: d.small,
    letterSpacing: "-.005em",
    minHeight: 36,
  },
  status: { flex: 1, minWidth: 0 },
  jump: {
    fontSize: d.ui,
    color: t.accent,
    fontWeight: 540,
    borderRadius: 8,
    padding: "6px 9px",
    backgroundColor: { default: "transparent", ":hover": t.hover },
    "@media (pointer:coarse)": { minHeight: 42, fontSize: 15 },
  },
});
const day = 86400000;
const monday = Date.UTC(2026, 0, 5);
const week = Array.from({ length: 7 }, (_, i) => i);
const labels = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const months = new Intl.DateTimeFormat(undefined, {
  calendar: "gregory",
  month: "long",
  timeZone: "UTC",
});
const longDate = new Intl.DateTimeFormat(undefined, {
  calendar: "gregory",
  dateStyle: "full",
  timeZone: "UTC",
});
const first = Date.UTC(1969, 11, 31),
  last = Date.UTC(10000, 0, 1);
function today() {
  const { at, offset } = now();
  return Date.parse(localDay({ createdAt: at, offset }));
}
function changeMonth(cursor: number, year: number, month: number) {
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(length, new Date(cursor).getUTCDate()));
}
type MonthData = { start: number; dates: Awaited<ReturnType<Journal["calendarDays"]>> };
type Props = {
  db: Journal;
  kind?: Kind;
  mobile: boolean;
  anchor: string;
  jump: (row: Head) => void;
  close: () => void;
};

// Keep the selected day independent of the device's current timezone.
// Six constant rows keep the pointer and keyboard targets fixed in February.
export function JournalCalendar({ db, kind, anchor, mobile, jump, close }: Props) {
  const [present] = useState(today);
  const [cursor, move] = useState(() => (anchor === "today" ? present : Date.parse(anchor)));
  const selected = new Date(cursor),
    month = selected.getUTCMonth(),
    year = selected.getUTCFullYear();
  const begin = Date.UTC(year, month);
  const start = begin - ((new Date(begin).getUTCDay() + 6) % 7) * day;
  const [loaded, show] = useState<MonthData>();
  const [hint, report] = useState("");
  const [hover, point] = useState<number>();
  const dayRef = useRef<HTMLButtonElement>(null);
  const focus = useRef(true),
    opening = useRef(0);
  useLayoutEffect(() => {
    if (focus.current) dayRef.current?.focus({ preventScroll: true });
    focus.current = false;
  }, [cursor]);
  useLayoutEffect(
    () => () => {
      opening.current++;
    },
    [],
  );
  useEffect(() => {
    let read: AbortController;
    const refresh = () => {
      read?.abort();
      const controller = (read = new AbortController());
      void db.calendarDays(start, kind, controller.signal).then(
        (dates) => {
          if (!controller.signal.aborted) show({ start, dates });
        },
        (error) => {
          if (!controller.signal.aborted) report(describe(error));
        },
      );
    };
    refresh();
    const stop = db.subscribe((n) => {
      if (n.messages.length) refresh();
    });
    return () => {
      read.abort();
      stop();
    };
  }, [db, kind, start]);
  const dates = loaded?.start === start ? loaded.dates : undefined;
  const lastYear = new Date(present).getUTCFullYear();
  const go = (stamp: number, keys = false) => {
    opening.current++;
    report("");
    point(undefined);
    const to = Math.min(last, Math.max(first, stamp));
    focus.current = keys && to !== cursor;
    move(to);
  };
  const step = (n: number) => changeMonth(cursor, year, month + n);
  const press = (e: KeyboardEvent<HTMLButtonElement>, stamp: number) => {
    const col = ((stamp - start) / day) % 7;
    const steps: Record<string, number> = {
      ArrowRight: stamp + day,
      ArrowLeft: stamp - day,
      ArrowDown: stamp + 7 * day,
      ArrowUp: stamp - 7 * day,
      Home: stamp - col * day,
      End: stamp + (6 - col) * day,
      PageUp: step(e.shiftKey ? -12 : -1),
      PageDown: step(e.shiftKey ? 12 : 1),
    };
    if (!Object.hasOwn(steps, e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    go(steps[e.key], true);
  };
  const open = async (stamp: number) => {
    if (!dates) return;
    const mark = dates.get(stamp);
    go(stamp, true);
    if (!mark) {
      report("No entries on this day");
      return;
    }
    const ticket = opening.current;
    try {
      const head = await db.head(mark.message);
      if (ticket !== opening.current) return;
      if (!head || (kind && head.event.body.kind !== kind)) {
        report("This entry is no longer available.");
        return;
      }
      jump(head);
    } catch (error) {
      if (ticket === opening.current) report(describe(error));
    }
  };
  const tools = (
    <span {...stylex.props(s.tools)}>
      <label {...stylex.props(s.picker)}>
        <span {...stylex.props(s.text)}>{months.format(cursor)}</span>
        <select
          aria-label="Month"
          {...stylex.props(s.select)}
          value={month}
          onChange={(e) => go(changeMonth(cursor, year, Number(e.currentTarget.value)))}
        >
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={i}>
              {months.format(Date.UTC(year, i))}
            </option>
          ))}
        </select>
      </label>
      <label {...stylex.props(s.picker, s.year)}>
        {year}
        <ChevronDown size={13} aria-hidden {...stylex.props(s.caret)} />
        <select
          aria-label="Year"
          {...stylex.props(s.select)}
          value={year}
          onChange={(e) => go(changeMonth(cursor, Number(e.currentTarget.value), month))}
        >
          {year > lastYear && <option value={year}>{year}</option>}
          {Array.from({ length: lastYear - 1969 + 1 }, (_, i) => (
            <option key={i} value={lastYear - i}>
              {lastYear - i}
            </option>
          ))}
        </select>
      </label>
      <Icon
        label="Previous month"
        glyph={ChevronLeft}
        disabled={begin <= first}
        size={16}
        onClick={() => go(step(-1))}
      />
      <Icon
        label="Next month"
        glyph={ChevronRight}
        disabled={begin >= last}
        size={16}
        onClick={() => go(step(1))}
      />
    </span>
  );
  const count = dates?.get(hover ?? cursor)?.count;
  const total =
    dates && Array.from(dates.keys()).filter((n) => new Date(n).getUTCMonth() === month).length;
  return (
    <Panel compact heading={tools} title="Jump to date" mobile={mobile} close={close}>
      <div {...stylex.props(s.body)}>
        <div {...stylex.props(s.week)} aria-hidden>
          {week.map((d) => (
            <span key={d} {...stylex.props(s.weekday)}>
              {labels.format(monday + d * day)}
            </span>
          ))}
        </div>
        <div
          role="group"
          aria-label="Days"
          aria-busy={!dates}
          onMouseLeave={() => point(undefined)}
        >
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} {...stylex.props(s.week)}>
              {week.map((k) => {
                const stamp = start + day * (i * 7 + k);
                const date = new Date(stamp);
                const value = dates?.get(stamp)?.count;
                const current = stamp === cursor;
                const detail = value ? value + (value === 1 ? " entry" : " entries") : "No entries";
                return (
                  <button
                    key={k}
                    {...stylex.props(
                      s.entry,
                      date.getUTCMonth() !== month && s.muted,
                      !!value && s.recorded,
                      current && s.selected,
                      present === stamp && s.today,
                    )}
                    ref={current ? dayRef : undefined}
                    tabIndex={current ? 0 : -1}
                    data-day={date.toISOString().split("T")[0]}
                    aria-label={longDate.format(stamp) + (dates ? ", " + detail : "")}
                    aria-current={present === stamp ? "date" : undefined}
                    aria-pressed={current}
                    onMouseEnter={() => point(stamp)}
                    onKeyDown={(e) => press(e, stamp)}
                    onClick={() => void open(stamp)}
                  >
                    {date.getUTCDate()}
                    {value && <span {...stylex.props(s.mark)} />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div {...stylex.props(s.footer)}>
          <span {...stylex.props(s.status)} aria-live={hint ? "polite" : "off"}>
            {hint ||
              (count
                ? count + (count === 1 ? " entry" : " entries")
                : total === undefined
                  ? ""
                  : !total
                    ? "No entries this month"
                    : total + (total === 1 ? " day with entries" : " days with entries"))}
          </span>
          <button {...stylex.props(s.jump)} onClick={() => go(present, true)}>
            Today
          </button>
        </div>
      </div>
    </Panel>
  );
}
