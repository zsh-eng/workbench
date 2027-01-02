import { useEntryPress, type Actions as ShowActions } from "./EntryMenu";
import { PureComponent, createRef, memo, useId, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  FileText,
  MessageCircle,
  PenLine,
} from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { Attachment, type ViewPhoto } from "./Media";
import { Icon } from "./controls";
import { Quotation } from "./Quotation";
import { localDay, now } from "./model";
import type { Journal, Head, Notice } from "./store";
import {
  around,
  chunk,
  dayLabel,
  describe,
  emptySlice,
  extend,
  latest,
  revisionTime,
  timeOf,
  type Kind,
  type Slice,
} from "./stream";

const arrival = stylex.keyframes({
  from: { transform: "translateY(7px) scale(.975)", opacity: 0.4 },
  to: { transform: "translateY(0) scale(1)", opacity: 1 },
});
const s = stylex.create({
  section: { position: "relative", flex: "1 1 0", minHeight: 0, minWidth: 0 },
  port: {
    position: "absolute",
    inset: 0,
    overscrollBehaviorY: "contain",
    overflowY: "auto",
    overflowX: "hidden",
    scrollPaddingBlock: 38,
    overflowAnchor: "none",
    scrollbarWidth: "thin",
    WebkitOverflowScrolling: "touch",
  },
  stack: {
    display: "flex",
    minHeight: "100%",
    flexDirection: "column",
    marginInline: "auto",
    maxWidth: 744,
    paddingInline: 22,
    paddingTop: 12,
    paddingBottom: 14,
    justifyContent: "flex-end",
    "@media (max-width:640px)": { paddingInline: 12, paddingBottom: 10 },
  },
  index: {
    justifyContent: "flex-start",
    paddingTop: 0,
    paddingBottom: 24,
  },
  group: {
    alignSelf: "flex-start",
    textAlign: "left",
    color: t.faint,
    fontSize: d.small,
    fontWeight: 530,
    margin: "14px 0 0",
    padding: "8px 9px 6px",
    borderRadius: d.l,
    letterSpacing: "-.006em",
  },
  item: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    borderRadius: 10,
    paddingInline: 5,
    color: t.muted,
    "@media (hover:hover)": { ":hover": { backgroundColor: t.hover } },
    ":focus-within": { backgroundColor: t.hover },
  },
  documentQuote: { width: "100%", paddingTop: 6 },
  more: {
    flexShrink: 0,
    minWidth: 50,
    height: 44,
    paddingInline: 4,
    display: "grid",
    justifyItems: "end",
    alignItems: "center",
    color: t.faint,
    "--dots": "0",
    "@media (hover:hover)": { ":hover": { "--dots": "1", color: t.ink } },
    ":focus-visible": { "--dots": "1", color: t.ink },
  },
  dots: { gridArea: "1 / 1", opacity: "var(--dots)" },
  result: { backgroundColor: t.accentSoft },
  read: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 62,
    gap: 12,
    alignItems: "center",
    textAlign: "left",
    padding: "9px 10px 9px 4px",
    color: t.muted,
    fontSize: d.ui,
    lineHeight: 1.45,
    "@media (pointer:coarse)": { minHeight: 68, fontSize: 14 },
  },
  lines: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, gap: 2 },
  line: { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" },
  name: {
    fontSize: 15,
    letterSpacing: "-.017em",
    fontWeight: 555,
    color: t.ink,
    "@media (pointer:coarse)": { fontSize: 16 },
  },
  when: {
    gridArea: "1 / 1",
    opacity: "calc(1 - var(--dots))",
    fontSize: d.small,
    color: t.faint,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  blank: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    flex: 1,
    flexDirection: "column",
    gap: 8,
    marginTop: "-5vh",
    color: t.faint,
    fontSize: 14,
    letterSpacing: "-.012em",
  },
  lead: { fontSize: 18, fontWeight: 560, letterSpacing: "-.025em", color: t.ink, marginTop: 6 },
  date: {
    alignSelf: "center",
    fontSize: d.small,
    color: t.faint,
    fontWeight: 530,
    fontVariantNumeric: "tabular-nums",
    lineHeight: "1.4",
    padding: "5px 11px",
    borderRadius: 18,
    marginBlock: 16,
  },
  dayButton: {
    cursor: "pointer",
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    ":hover": { color: t.ink },
  },
  row: {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 4,
    marginTop: 10,
    minWidth: 0,
    "--actions": "0",
    ":hover": { "--actions": "1" },
    ":focus-within": { "--actions": "1" },
  },
  tight: { marginTop: 3 },
  arrival: {
    transformOrigin: "bottom right",
    animationName: arrival,
    animationDuration: "180ms",
    animationTimingFunction: d.ease,
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  button: {
    display: "grid",
    placeItems: "center",
    width: 32,
    height: 32,
    color: t.muted,
    borderRadius: 32,
    flexShrink: 0,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    opacity: "var(--actions)",
    "@media (pointer:coarse)": { display: "none" },
  },
  bubble: {
    display: "flow-root",
    padding: "9px 13px 8px",
    fontSize: 14,
    lineHeight: "1.47",
    letterSpacing: "-.011em",
    position: "relative",
    borderRadius: "17px 17px 6px 17px",
    color: t.ink,
    backgroundColor: "color-mix(in srgb, var(--accent) 6%, var(--canvas))",
    maxWidth: "min(82%,560px)",
    minWidth: 78,
    overflowWrap: "anywhere",
    "@media (pointer:coarse)": {
      fontSize: 16,
      lineHeight: "1.41",
      letterSpacing: "-.012em",
      maxWidth: "min(86%,542px)",
    },
  },
  joinBefore: { borderTopRightRadius: 6 },
  doc: { width: "min(86%,348px)", paddingBlock: 12 },
  media: { width: "min(80%,302px)" },
  place: { width: "min(82%,294px)", paddingInline: 10 },
  locationRow: { display: "flex", alignItems: "flex-end", gap: 8, flexWrap: "wrap" },
  locationContent: { flex: "1 1 174px", minWidth: 0 },
  footer: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    rowGap: 4,
    columnGap: 8,
    color: t.muted,
    fontSize: d.micro,
    marginTop: 3,
  },
  documentFooter: { marginTop: 8, paddingInlineStart: 48 },
  metaTime: { marginTop: 0, marginLeft: "auto" },
  disclosure: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    minHeight: 24,
    paddingInline: 5,
    marginInlineStart: -5,
    borderRadius: 8,
    color: t.muted,
    fontSize: d.small,
    fontWeight: 450,
    "@media (hover:hover)": { ":hover": { backgroundColor: t.hover } },
    "@media (pointer:coarse)": { minHeight: 44 },
  },
  speech: { marginTop: 4, fontSize: "0.94em" },
  withCaption: { marginTop: 6, display: "block" },
  photos: { padding: 10, width: "min(83%,315px)" },
  text: { whiteSpace: "pre-wrap", userSelect: "text", WebkitUserSelect: "text" },
  link: {
    color: t.accent,
    textDecorationLine: "underline",
    textDecorationColor: t.ring,
    textUnderlineOffset: "2px",
  },
  time: {
    display: "inline-block",
    verticalAlign: "baseline",
    whiteSpace: "nowrap",
    lineHeight: "16px",
    color: t.muted,
    letterSpacing: "-.008em",
    fontVariantNumeric: "tabular-nums",
    marginTop: 5,
    marginLeft: 11,
    fontSize: 11,
    fontWeight: 430,
    padding: 0,
    minHeight: 16,
  },
  together: { whiteSpace: "nowrap" },
  reserve: {
    visibility: "hidden",
    pointerEvents: "none",
    userSelect: "none",
    WebkitUserSelect: "none",
    height: 0,
    minHeight: 0,
    marginTop: 0,
    verticalAlign: "bottom",
  },
  stamp: { position: "absolute", bottom: 8, right: 13 },
  marked: { fontWeight: 580, color: t.accent },
  onPhoto: {
    position: "absolute",
    right: 10,
    bottom: 10,
    padding: "2px 8px",
    borderRadius: 12,
    color: "white",
    backgroundColor: "rgba(10,16,20,.61)",
    fontWeight: 510,
    margin: 0,
    fontSize: 11,
    lineHeight: "16px",
    "::before": { content: '""', position: "absolute", inset: -5 },
  },
  last: { boxShadow: "0 0 0 2px var(--ring)" },
  floating: {
    position: "absolute",
    bottom: 13,
    left: "50%",
    transform: "translateX(-50%)",
    color: t.ink,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: t.pop,
    borderRadius: 99,
    boxShadow: t.shadow,
    zIndex: 2,
    width: 39,
    height: 39,
    "@media (pointer:coarse)": { height: 44, width: 44 },
  },
  edge: { color: t.faint, fontSize: d.small, paddingBlock: 9, margin: "0 auto", display: "block" },
});

function Text({ text, stamp }: { text: string; stamp: string }) {
  const links: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const url = m[0].replace(/[.,!?;:)\]}]+$/, "");
    if (!URL.canParse(url)) continue;
    links.push(
      text.slice(last, m.index),
      <a
        key={m.index}
        {...stylex.props(s.link)}
        data-external=""
        target="_blank"
        rel="noopener noreferrer"
        href={url}
      >
        {url}
      </a>,
    );
    last = m.index + url.length;
  }
  const suffix = text.slice(last);
  const word = /(?:^|\s)(\S{1,17})$/u.exec(suffix)?.[1] ?? "";
  return (
    <span {...stylex.props(s.text)}>
      {links}
      {suffix.slice(0, suffix.length - word.length)}
      <span {...stylex.props(s.together)}>
        {word}
        <span aria-hidden {...stylex.props(s.time, s.reserve)}>
          {stamp}
        </span>
      </span>
    </span>
  );
}
type Fold = (control: HTMLButtonElement, change: () => void) => void;
function Transcript({ text, fold, stamp }: { text: string; fold: Fold; stamp?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <>
      <div {...stylex.props(s.footer)}>
        <button
          type="button"
          {...stylex.props(s.disclosure)}
          aria-label={open ? "Hide transcript" : "Show transcript"}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={(event) => {
            event.stopPropagation();
            fold(event.currentTarget, () => setOpen(!open));
          }}
        >
          Transcript
          <Chevron aria-hidden size={13} />
        </button>
        {stamp}
      </div>
      {open && (
        <div id={id} dir="auto" {...stylex.props(s.text, s.speech)}>
          {text}
        </div>
      )}
    </>
  );
}
type Actions = {
  db: Journal;
  photo: ViewPhoto;
  actions: ShowActions;
  follow: (head: Head) => void;
  dates: (iso: string) => void;
  edit: (head: Head) => void;
};
type Item = Actions & {
  fold: Fold;
  head: Head;
  date?: string;
  before: boolean;
  arrival: boolean;
  marked: boolean;
};
const Message = memo(function Message({
  fold,
  db,
  photo,
  actions,
  follow,
  dates,
  edit,
  head,
  date,
  before,
  arrival,
  marked,
}: Item) {
  const e = head.event,
    body = e.body;
  const press = useEntryPress(head, actions);
  const conflicted = head.tips.length > 1;
  const label = conflicted ? "Concurrent edits" : head.count > 1 || e.clock > 1 ? "Edited" : "";
  const caption = body.kind === "document" ? "" : body.text;
  const transcript = body.kind === "voice" && body.transcript?.trim() ? body.transcript : undefined;
  const attachment = <Attachment db={db} head={head} open={photo} edit={edit} />;
  const stamp = (
    <button
      {...stylex.props(
        s.time,
        caption ? s.stamp : s.metaTime,
        conflicted && s.marked,
        body.kind === "photos" && !body.text && s.onPhoto,
      )}
      aria-label={label ? label + " · Entry history" : "Entry details"}
      title={revisionTime(e)}
      onClick={(ev) => actions(head, ev.currentTarget, undefined, conflicted)}
    >
      {label && label + " · "}
      <time dateTime={new Date(e.createdAt).toISOString()}>{timeOf(e)}</time>
    </button>
  );
  return (
    <>
      {date && (
        <button
          {...stylex.props(s.date, s.dayButton)}
          data-calendar-trigger=""
          onClick={() => dates(localDay(e))}
        >
          {date}
        </button>
      )}
      <article
        data-message={e.message}
        aria-label={body.kind + " at " + timeOf(e)}
        {...stylex.props(s.row, before && s.tight, arrival && s.arrival)}
      >
        <button
          {...stylex.props(s.button)}
          aria-label="Entry actions"
          onClick={(ev) => actions(head, ev.currentTarget)}
        >
          <Ellipsis size={17} />
        </button>
        <div
          {...stylex.props(
            s.bubble,
            before && s.joinBefore,
            body.kind === "photos" && s.photos,
            body.kind === "document" && s.doc,
            body.kind === "voice" && s.media,
            body.kind === "place" && s.place,
            marked && s.last,
          )}
          data-bubble=""
          {...press}
        >
          {e.reply && <Quotation db={db} reply={e.reply} follow={follow} />}
          {body.kind === "place" && !caption ? (
            <div {...stylex.props(s.locationRow)}>
              <div {...stylex.props(s.locationContent)}>{attachment}</div>
              {stamp}
            </div>
          ) : (
            <>
              {attachment}
              {body.kind === "document" ? (
                <div {...stylex.props(s.footer, s.documentFooter)}>
                  <span>Document</span>
                  {stamp}
                </div>
              ) : transcript ? (
                <Transcript key={e.id} text={transcript} fold={fold} stamp={!caption && stamp} />
              ) : body.kind === "voice" && !caption ? (
                <div {...stylex.props(s.footer)}>{stamp}</div>
              ) : (
                !caption && stamp
              )}
              {caption && (
                <div
                  {...stylex.props(
                    (body.kind === "voice" || body.kind === "place") && s.withCaption,
                  )}
                >
                  <Text text={caption} stamp={(label ? label + " · " : "") + timeOf(e)} />
                  {stamp}
                </div>
              )}
            </>
          )}
        </div>
      </article>
    </>
  );
});
type Props = Actions & {
  startSlot: HTMLDivElement | null;
  kind?: Kind;
  inspecting?: string;
  active: boolean;
  error: (msg: string) => void;
  goAll: () => void;
  compose: () => void;
  unfinished: boolean;
  onReady?: () => void;
};
type State = Slice & {
  ready: boolean;
  pinned: boolean;
  message?: string;
  flash?: string;
  fresh?: string;
};
type Anchor = { id: string; dy: number };
const today = () => {
  const { at, offset } = now();
  return localDay({ createdAt: at, offset });
};
function DocumentRow({
  db,
  follow,
  head,
  date,
  marked,
  edit,
  actions,
  dates,
}: Pick<Item, "db" | "follow" | "head" | "date" | "marked" | "edit" | "actions" | "dates">) {
  const press = useEntryPress(head, actions);
  const { event, tips } = head;
  const { body } = event;
  if (body.kind !== "document") return null;
  return (
    <>
      {date && (
        <button
          {...stylex.props(s.group, s.dayButton)}
          data-calendar-trigger=""
          onClick={() => dates(localDay(event))}
        >
          {date}
        </button>
      )}
      <article
        data-message={event.message}
        {...stylex.props(s.item, marked && s.result)}
        {...press}
      >
        {event.reply && (
          <div {...stylex.props(s.documentQuote)}>
            <Quotation db={db} reply={event.reply} follow={follow} />
          </div>
        )}
        <button
          {...stylex.props(s.read)}
          aria-label={"Open " + body.title}
          onClick={() => edit(head)}
        >
          <span {...stylex.props(s.lines)}>
            <span {...stylex.props(s.line, s.name)}>{body.title}</span>
            {body.text && <span {...stylex.props(s.line)}>{body.text}</span>}
          </span>
        </button>
        <button
          {...stylex.props(s.more)}
          title="Entry actions"
          aria-label="Entry actions"
          onClick={(ev) => actions(head, ev.currentTarget)}
        >
          <time
            dateTime={new Date(event.createdAt).toISOString()}
            title={revisionTime(event)}
            {...stylex.props(s.when, tips.length > 1 && s.marked)}
          >
            {tips.length > 1 ? "Versions" : timeOf(event)}
          </time>
          <Ellipsis size={16} aria-hidden {...stylex.props(s.dots)} />
        </button>
      </article>
    </>
  );
}

function sameRun(a?: Head, b?: Head) {
  if (!a || !b) return false;
  return b.event.createdAt - a.event.createdAt < 300000 && localDay(a.event) === localDay(b.event);
}
const collection = {
  text: "text entries",
  photos: "photos",
  document: "documents",
  place: "places",
  voice: "recordings",
};

export class Timeline extends PureComponent<Props, State> {
  state: State = { ...emptySlice, ready: false, pinned: true };
  port = createRef<HTMLDivElement>();
  disconnect?: () => void;
  resize?: ResizeObserver;
  epoch = 0;
  busy = false;
  disposed = false;
  sticky = true;
  unmark = 0;
  refresh = 0;
  target?: Head;
  anchor?: Anchor;
  private landed?: string;
  private restoreAnchor?: Anchor;
  // Measure only when the user asks for a month. A result at the
  // edge of a page may not be able to scroll all the way to center.
  recordedDate() {
    const el = this.port.current;
    if (!el) return;
    const { top, bottom } = el.getBoundingClientRect();
    let nearest = Infinity,
      found: string | undefined;
    for (const node of el.querySelectorAll<HTMLElement>("[data-message]")) {
      const box = node.getBoundingClientRect();
      if (box.bottom <= top || box.top >= bottom) continue;
      const id = node.dataset.message;
      const distance = Math.abs(box.top + box.bottom - top - bottom);
      if (id === this.landed) {
        found = id;
        break;
      }
      if (distance < nearest) {
        nearest = distance;
        found = id;
      }
    }
    const head =
      this.state.rows.find((row) => row.event.message === found) ?? this.state.rows.at(-1);
    return head && localDay(head.event);
  }
  private moved = () => {
    this.landed = undefined;
  };

  componentDidMount() {
    this.disposed = false;
    this.disconnect = this.props.db.subscribe(this.changed);
    this.resize = new ResizeObserver(() => {
      const el = this.port.current;
      if (!el || !el.clientHeight) return;
      if (this.sticky && !this.state.later) this.end();
    });
    this.resize.observe(this.port.current!);
    void this.newest();
  }
  componentWillUnmount() {
    this.epoch++;
    this.disposed = true;
    this.resize?.disconnect();
    this.disconnect?.();
    clearTimeout(this.unmark);
    cancelAnimationFrame(this.refresh);
  }
  getSnapshotBeforeUpdate(previous: Props, prev: State) {
    if (previous.inspecting !== this.props.inspecting) {
      const el = this.port.current;
      const id = this.props.inspecting ?? previous.inspecting;
      const node = el?.querySelector<HTMLElement>('[data-message="' + id + '"]');
      if (el && node) {
        const view = el.getBoundingClientRect(),
          bounds = node.getBoundingClientRect();
        if (bounds.bottom > view.top && bounds.top < view.bottom)
          return { id: id!, dy: bounds.top - view.top };
      }
      return this.visible();
    }
    return prev.rows !== this.state.rows ? this.visible() : null;
  }
  componentDidUpdate(_: Props, old: State, anchor: Anchor | null) {
    if (old.rows === this.state.rows) {
      if (anchor) this.align(anchor);
      return;
    }
    const chosen = this.state.message;
    if (chosen) {
      const target = this.port.current?.querySelector<HTMLElement>(
        '[data-message="' + chosen + '"]',
      );
      if (this.restoreAnchor?.id === chosen) this.align(this.restoreAnchor);
      else target?.scrollIntoView({ block: "center", behavior: "instant" });
      this.restoreAnchor = undefined;
      this.sticky = false;
      clearTimeout(this.unmark);
      this.unmark = window.setTimeout(this.clearMark, 1500);
    } else if (this.sticky && !this.state.later) this.end();
    else if (anchor) this.align(anchor);
    this.anchor = this.visible() ?? undefined;
    this.updatePin();
    this.props.onReady?.();
  }
  clearMark = () => this.setState({ flash: undefined });
  visible() {
    const el = this.port.current;
    if (!el?.clientHeight) return this.anchor ?? null;
    const top = el.getBoundingClientRect().top;
    for (const node of el.querySelectorAll("[data-message]")) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > top) return { id: node.getAttribute("data-message")!, dy: rect.top - top };
    }
    return null;
  }
  align(anchor: Anchor) {
    const el = this.port.current;
    const target = el?.querySelector<HTMLElement>('[data-message="' + anchor.id + '"]');
    if (el && target)
      el.scrollTop +=
        target.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.dy;
  }
  end() {
    const el = this.port.current;
    if (el) el.scrollTop = this.props.kind === "document" ? 0 : el.scrollHeight;
  }
  fold: Fold = (control, change) => {
    const el = this.port.current!;
    const row = control.closest("[data-message]")!;
    const viewport = el.getBoundingClientRect();
    const before = row.getBoundingClientRect().top;
    const pinned = this.sticky && !this.state.later && !row.nextElementSibling;
    flushSync(change);
    // Follow a short last recording to the bottom. For a long transcript
    // stop at the player, and keep an older recording in place when reading.
    const top = row.getBoundingClientRect().top;
    if (pinned) el.scrollTop += top - viewport.top - 8;
    else el.scrollTop += top - before;
    this.updatePin();
    this.anchor = this.visible() ?? undefined;
  };
  updatePin() {
    const el = this.port.current;
    if (!el?.clientHeight) return;
    const remaining =
      this.props.kind === "document"
        ? el.scrollTop
        : el.scrollHeight - el.clientHeight - el.scrollTop;
    this.sticky = remaining < 22 && !this.state.later;
    const pinned = remaining < 190 && !this.state.later;
    if (this.state.pinned !== pinned) this.setState({ pinned });
  }
  scrolled = () => {
    const el = this.port.current;
    if (!el?.clientHeight || !this.props.active) return;
    this.updatePin();
    if (this.busy) return;
    const top = el.scrollTop,
      bottom = el.scrollHeight - top - el.clientHeight;
    const index = this.props.kind === "document";
    if ((index ? bottom : top) < 420 && this.state.earlier) void this.adjacent(false);
    else if ((index ? top : bottom) < 420 && this.state.later) void this.adjacent(true);
  };
  async load(
    action: () => Promise<Slice>,
    mode: "end" | "jump" | "keep",
    message?: string,
    fresh?: string,
  ) {
    if (mode !== "jump") this.restoreAnchor = undefined;
    const ticket = ++this.epoch;
    this.busy = true;
    try {
      const slice = await action();
      if (this.epoch !== ticket || this.disposed) return;
      if (mode === "end") {
        this.sticky = true;
        this.landed = undefined;
      }
      if (mode === "jump") this.landed = message;
      if (mode === "jump") this.sticky = false;
      this.setState({ ...slice, ready: true, message, flash: message, fresh }, () => {
        if (this.epoch === ticket) {
          this.busy = false;
          this.target = undefined;
        }
      });
    } catch (e) {
      if (this.epoch === ticket && !this.disposed) {
        this.busy = false;
        this.target = undefined;
        this.props.error(describe(e));
      }
    }
  }
  newest = (fresh?: string) =>
    this.load(() => latest(this.props.db, this.props.kind), "end", undefined, fresh);
  jump = (row: Head, restore?: Anchor) => {
    this.restoreAnchor = restore;
    this.target = row;
    return this.load(() => around(this.props.db, row, this.props.kind), "jump", row.event.message);
  };
  async restorePosition(anchor: Anchor) {
    const ticket = this.epoch;
    const row = await this.props.db.head(anchor.id).catch((err) => this.props.error(describe(err)));
    if (!row || this.disposed || ticket !== this.epoch) return;
    await this.jump(row, anchor);
  }
  adjacent = (newer: boolean) =>
    this.load(() => extend(this.props.db, this.state, newer, this.props.kind), "keep");
  changed = ({ messages }: Notice) => {
    if (!messages.length || this.refresh) return;
    this.refresh = requestAnimationFrame(() => {
      this.refresh = 0;
      if (this.disposed || this.target) return;
      const id = this.sticky ? undefined : this.visible()?.id;
      const rows = this.state.rows;
      const i = rows.findIndex((h) => h.event.message === id);
      if (i < 0)
        void this.load(
          () => latest(this.props.db, this.props.kind, Math.max(rows.length, chunk)),
          "keep",
        );
      else
        void this.load(
          () =>
            around(
              this.props.db,
              rows[i],
              this.props.kind,
              Math.max(chunk, Math.min(2 * chunk, i)),
            ),
          "keep",
        );
    });
  };
  render() {
    const { kind, db, photo, actions, edit } = this.props;
    const { rows, pinned, ready, earlier, later, flash, fresh } = this.state;
    const date = today();
    // Keep one ascending history window for search, reconciliation and
    // paging. Only Documents reads it as a newest-first index.
    const index = kind === "document";
    const items = index ? rows.slice().reverse() : rows;
    const edge = (newer: boolean) =>
      (newer ? later : earlier) && (
        <button {...stylex.props(s.edge)} onClick={() => void this.adjacent(newer)}>
          {newer ? "Later entries" : "Earlier entries"}
        </button>
      );
    return (
      <section aria-label="Journal entries" {...stylex.props(s.section)}>
        <div
          {...stylex.props(s.port)}
          data-stream=""
          ref={this.port}
          tabIndex={0}
          onScroll={this.scrolled}
          onWheel={this.moved}
          onTouchMove={this.moved}
          onKeyDown={(e) => {
            if (["PageDown", "PageUp", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
              this.moved();
          }}
        >
          <div {...stylex.props(s.stack, index && s.index)}>
            {ready && !rows.length && (
              <div {...stylex.props(s.blank)}>
                {index ? (
                  <FileText size={22} strokeWidth={1.6} />
                ) : kind ? (
                  <MessageCircle size={24} strokeWidth={1.6} />
                ) : (
                  <PenLine size={24} strokeWidth={1.6} />
                )}
                <span {...stylex.props(s.lead)}>
                  {kind ? "No " + collection[kind] + " yet" : "What’s on your mind?"}
                </span>
                {index ? (
                  <button onClick={this.props.compose}>
                    {this.props.unfinished ? "Open writing draft" : "Write a document"}
                  </button>
                ) : kind ? (
                  <button onClick={this.props.goAll}>All entries</button>
                ) : (
                  <span>A space for you, one thought at a time.</span>
                )}
              </div>
            )}
            {edge(index)}
            {items.map((head, i) => {
              const a = items[i - 1],
                day = localDay(head.event),
                id = head.event.message;
              const group = !a || day !== localDay(a.event) ? dayLabel(day, date) : undefined;
              if (index)
                return (
                  <DocumentRow
                    key={id}
                    db={db}
                    follow={this.props.follow}
                    head={head}
                    actions={actions}
                    edit={edit}
                    dates={this.props.dates}
                    date={group}
                    marked={id === flash}
                  />
                );
              return (
                <Message
                  key={id}
                  fold={this.fold}
                  head={head}
                  db={db}
                  photo={photo}
                  actions={actions}
                  follow={this.props.follow}
                  edit={edit}
                  marked={id === flash}
                  arrival={id === fresh}
                  before={sameRun(a, head)}
                  dates={this.props.dates}
                  date={group}
                />
              );
            })}
            {edge(!index)}
          </div>
        </div>
        {!pinned &&
          index &&
          this.props.startSlot &&
          createPortal(
            <Icon
              label="Latest entries"
              glyph={ArrowUp}
              size={17}
              onClick={() => void this.newest()}
            />,
            this.props.startSlot,
          )}
        {!pinned && !index && (
          <button
            aria-label="Latest entries"
            {...stylex.props(s.floating)}
            onClick={() => void this.newest()}
          >
            <ArrowDown size={17} />
          </button>
        )}
      </section>
    );
  }
}
