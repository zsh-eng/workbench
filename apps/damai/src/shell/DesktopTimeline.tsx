import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type Ref,
  type ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { ArrowLeft, Check } from "lucide-react";
import { composingKey } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import { Icon, ui } from "../design/ui";
import type { HistoryRow } from "../vault/history";

const s = stylex.create({
  frame: {
    width: "100%",
    height: "100%",
    display: "grid",
    gridTemplateColumns: "minmax(0,1fr) clamp(246px,22vw,296px)",
    gridTemplateRows: "minmax(0,1fr)",
    backgroundColor: t.canvas,
    color: t.ink,
    fontSize: d.ui,
  },
  head: {
    height: d.top,
    flexShrink: 0,
    paddingInline: 11,
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  bar: {
    display: "grid",
    alignItems: "center",
    gridTemplateColumns: "minmax(38px,1fr) minmax(0,36%) minmax(0,1fr)",
    gap: 8,
  },
  name: { textAlign: "center", fontWeight: 450, letterSpacing: "-.01em", color: t.muted },
  date: {
    textAlign: "end",
    paddingInlineEnd: 7,
    fontSize: d.small,
    fontVariantNumeric: "tabular-nums",
    color: t.faint,
  },
  stage: {
    containerType: "inline-size",
    isolation: "isolate",
    position: "relative",
    overflow: "hidden",
  },
  host: { height: "100%" },
  panel: {
    backgroundColor: t.panel,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: t.border,
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  heading: {
    paddingInline: 19,
    fontSize: d.ui,
    fontWeight: 550,
    letterSpacing: "-.02em",
  },
  scroll: { paddingInline: 10, paddingBottom: 24, scrollbarWidth: "thin" },
  versions: {
    minHeight: 36,
    outlineStyle: "none",
    "--version-cursor": { default: "none", ":focus-visible": "inset 0 0 0 1.5px var(--ring)" },
  },
  day: {
    position: "sticky",
    top: 0,
    paddingInline: 9,
    height: 34,
    fontSize: d.small,
    fontWeight: 500,
    color: t.faint,
    backgroundColor: t.panel,
  },
  option: {
    minHeight: 36,
    paddingInline: 9,
    paddingBlock: 6,
    display: "grid",
    gridTemplateColumns: "minmax(0,1fr) 15px",
    scrollMarginBlockStart: 34,
    scrollMarginBlockEnd: 4,
    fontVariantNumeric: "tabular-nums",
    "@media (pointer:coarse)": { minHeight: 44 },
  },
  selected: {
    color: t.accent,
    backgroundColor: { default: t.accentSoft, ":hover": t.accentSoft, ":active": t.accentSoft },
    boxShadow: "var(--version-cursor)",
    "@media (forced-colors:active)": { outline: "2px solid Highlight", outlineOffset: -2 },
  },
  detail: { display: "inline-block", marginInlineStart: 9, fontSize: d.small, color: t.muted },
  note: { paddingInline: 9, paddingTop: 10, fontSize: d.small, color: t.muted },
});

type Props = {
  name: string;
  rows: readonly HistoryRow[];
  stamps: readonly { title: string; caption: string }[];
  index: number;
  limited: boolean;
  problem: string;
  move: (index: number) => void;
  close: () => void;
  host: Ref<HTMLDivElement>;
  recovery: ReactNode;
};

// An untimed merge or a clock correction can separate edits from the same
// day. Group adjacent rows only, preserving the history's causal order.
function groupVersions(rows: Props["rows"], stamps: Props["stamps"]) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const currentDay = today.toDateString();
  const previousDay = yesterday.toDateString();
  const times = new Set<string>();
  const repeated = new Set<string>();
  const keys = stamps.map(({ title, caption }) => {
    const key = title + ", " + caption;
    if (times.has(key)) repeated.add(key);
    times.add(key);
    return key;
  });
  type Option = { index: number; title: string; detail: string; label: string };
  const groups: { heading: string; options: Option[] }[] = [];
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    const { title, caption } = stamps[index];
    const [day, zone] = caption.split(" · ");
    const at = row.source === "sample" ? row.exampleAt : row.at;
    const date = at === undefined ? "" : new Date(at).toDateString();
    const heading = !date
      ? caption
      : date === currentDay
        ? "Modified today"
        : date === previousDay
          ? "Modified yesterday"
          : "Modified " + day;
    let group = groups.at(-1);
    if (group?.heading !== heading) {
      group = { heading, options: [] };
      groups.push(group);
    }
    const current = row.source === "current";
    const detail = current
      ? "Current version"
      : row.source === "sample"
        ? "Sample edit"
        : repeated.has(keys[index])
          ? "Version " + (index + 1)
          : row.source === "local"
            ? "Saved on this device"
            : "";
    group.options.push({
      index,
      title: current && !date ? detail : zone ? title + " " + zone : title,
      detail: current && !date ? "" : detail,
      label: detail ? keys[index] + ", " + detail : keys[index],
    });
  }
  return groups;
}

export function DesktopTimeline({
  name,
  rows,
  stamps,
  index,
  limited,
  problem,
  move,
  close,
  host,
  recovery,
}: Props) {
  const prefix = useId();
  const list = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupVersions(rows, stamps), [rows, stamps]);
  const current = stamps[index];
  const end = rows.length - 1;

  useLayoutEffect(() => {
    // Let showModal focus the list, even while the worker is still opening.
    list.current!.autofocus = true;
  }, []);
  useLayoutEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [index, rows]);

  function navigate(e: KeyboardEvent) {
    if (e.metaKey || e.altKey || e.ctrlKey || composingKey(e.nativeEvent) || end < 0) return;
    const targets: Record<string, number> = {
      ArrowDown: index - 1,
      ArrowLeft: index - 1,
      ArrowUp: index + 1,
      ArrowRight: index + 1,
      Home: end,
      End: 0,
    };
    const target = targets[e.key];
    if (typeof target !== "number") return;
    e.preventDefault();
    move(Math.min(end, Math.max(0, target)));
  }

  return (
    <div {...stylex.props(s.frame)}>
      <div {...stylex.props(ui.col)}>
        <header {...stylex.props(s.head, s.bar)}>
          <Icon icon={ArrowLeft} label="Close version history" shortcut="Escape" onClick={close} />
          <div {...stylex.props(s.name, ui.truncate)}>{name}</div>
          <div {...stylex.props(s.date, ui.truncate)}>
            {current && current.title + " · " + current.caption}
          </div>
        </header>
        <section {...stylex.props(ui.fill, s.stage)} aria-label="Read-only preview">
          <div ref={host} {...stylex.props(s.host)} hidden={!!problem} />
          {problem && (
            <div {...stylex.props(ui.empty)} role="alert">
              {problem}
            </div>
          )}
        </section>
      </div>
      <aside {...stylex.props(ui.col, s.panel)}>
        <h2 {...stylex.props(ui.row, s.head, s.heading)}>Version history</h2>
        <div {...stylex.props(ui.fill, ui.scroll, s.scroll)}>
          <div
            ref={list}
            role="listbox"
            aria-label="Versions"
            aria-busy={!rows.length && !problem}
            aria-activedescendant={current ? prefix + index : undefined}
            tabIndex={0}
            {...stylex.props(s.versions)}
            onKeyDown={navigate}
          >
            {groups.map(({ heading, options }) => (
              <div key={options[0].index} role="group" aria-label={heading}>
                <div {...stylex.props(ui.row, s.day)} aria-hidden>
                  {heading}
                </div>
                {options.map((option) => (
                  <button
                    key={option.index}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    id={prefix + option.index}
                    aria-label={option.label}
                    aria-selected={index === option.index}
                    {...stylex.props(ui.listItem, s.option, index === option.index && s.selected)}
                    onClick={() => {
                      list.current?.focus({ preventScroll: true });
                      move(option.index);
                    }}
                  >
                    <span>
                      {option.title}
                      {option.detail && <span {...stylex.props(s.detail)}>{option.detail}</span>}
                    </span>
                    {index === option.index && <Check size={15} aria-hidden />}
                  </button>
                ))}
              </div>
            ))}
          </div>
          {rows.length === 1 ? (
            <p {...stylex.props(s.note)}>No earlier versions on this device.</p>
          ) : limited ? (
            <p {...stylex.props(s.note)}>Showing recent versions only.</p>
          ) : null}
        </div>
        {recovery}
      </aside>
    </div>
  );
}
