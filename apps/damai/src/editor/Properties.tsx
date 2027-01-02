import { useState, useRef, useLayoutEffect, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import {
  Braces,
  GraduationCap,
  BriefcaseBusiness,
  Server,
  BrainCircuit,
  Layers,
  BookOpen,
  CalendarDays,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Clock3,
  CodeXml,
  FileText,
  Flag,
  Hash,
  Highlighter,
  Link2,
  List,
  MapPin,
  Music2,
  NotebookPen,
  Quote,
  Star,
  Tag,
  Tags,
  TextCursorInput,
  Type,
  UserRound,
  UsersRound,
  Languages,
  Library,
  Fingerprint,
  Globe2,
  type LucideIcon,
} from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { parseFrontmatter, propertyChange, type Property, type Frontmatter } from "./frontmatter";
import { header } from "./header";

const s = stylex.create({
  inline: {
    fontFamily: d.sans,
    fontSize: d.ui,
    lineHeight: "20px",
    letterSpacing: "-.012em",
    color: t.prose,
    paddingBlock: "8px 12px",
    marginBottom: 15,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
    whiteSpace: "normal",
    userSelect: "none",
    cursor: "default",
    containerType: "inline-size",
  },
  panel: {
    fontFamily: d.sans,
    fontSize: d.ui,
    lineHeight: "20px",
    color: t.prose,
    paddingInline: 8,
    paddingBottom: 15,
    marginBottom: 11,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
    containerType: "inline-size",
  },
  simple: { borderBottomWidth: 0, paddingBlock: "3px 0", marginBottom: 14 },
  line: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
    minHeight: 26,
  },
  action: {
    display: "inline-flex",
    alignItems: "flex-start",
    gap: 6,
    fontSize: d.small,
    lineHeight: "18px",
    borderRadius: d.s,
    padding: "4px 5px",
    color: { default: t.faint, ":hover": t.ink },
    backgroundColor: { default: "transparent", ":hover": t.hover },
    minWidth: 0,
  },
  fold: { marginInlineStart: -6, fontWeight: 500, color: t.muted },
  source: { marginInlineEnd: -5, flexShrink: 0 },
  secondary: { marginInlineStart: -5, marginBlockStart: 2 },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(100px, 23%) minmax(0,1fr)",
    columnGap: 14,
    alignItems: "start",
    paddingBlock: 2,
    "@container (max-width:340px)": {
      gridTemplateColumns: "minmax(76px,33%) minmax(0,1fr)",
      columnGap: 9,
    },
  },
  compact: { display: "flex", alignItems: "start", gap: 12 },
  sideRow: { display: "block", paddingBlock: 5 },
  label: {
    display: "flex",
    gap: 8,
    color: t.faint,
    alignItems: "flex-start",
    overflowWrap: "anywhere",
    paddingBlock: 3,
    minWidth: 0,
  },
  sideLabel: { fontSize: d.small, paddingBlock: "0 1px", gap: 6 },
  // Keep the icon on the first line when a name or tag wraps. Labels,
  // actions and values have different line heights.
  icon: { display: "inline-flex", height: "1lh", alignItems: "center", flexShrink: 0 },
  field: { minWidth: 0, flexGrow: 1 },
  value: {
    display: "block",
    textAlign: "start",
    fontSize: d.ui,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    lineHeight: "20px",
    width: "100%",
    padding: "3px 5px",
    marginInlineStart: -5,
    color: t.prose,
    borderRadius: d.s,
    fontVariantNumeric: "tabular-nums",
    userSelect: "text",
  },
  editable: {
    backgroundColor: { default: "transparent", ":hover": t.hover, ":focus-visible": t.hover },
  },
  input: {
    backgroundColor: t.well,
    outlineStyle: "solid",
    outlineWidth: 1,
    outlineColor: t.ring,
    caretColor: t.accent,
  },
  muted: { color: t.faint },
  tag: {
    display: "inline-flex",
    alignItems: "flex-start",
    gap: 4,
    color: t.accent,
    marginInlineEnd: 12,
    overflowWrap: "anywhere",
    maxWidth: "100%",
    verticalAlign: "top",
  },
  time: { marginInlineStart: 8, color: t.faint },
  warning: { fontSize: d.small, color: t.danger },
  code: { fontFamily: d.mono, fontSize: d.small },
  more: { marginBlockStart: 4 },
});
function LineIcon({ glyph: Glyph, size = 14 }: { glyph: LucideIcon; size?: number }) {
  return (
    <span aria-hidden {...stylex.props(s.icon)}>
      <Glyph size={size} strokeWidth={1.7} />
    </span>
  );
}

type Meta = [string, LucideIcon];
const labels = new Map<string, Meta>([
  ["creationdate", ["Created", CalendarDays]],
  ["createddate", ["Created", CalendarDays]],
  ["createdat", ["Created", CalendarDays]],
  ["created", ["Created", CalendarDays]],
  ["date", ["Date", CalendarDays]],
  ["modificationdate", ["Modified", CalendarClock]],
  ["modifieddate", ["Modified", CalendarClock]],
  ["updatedat", ["Updated", Clock3]],
  ["modified", ["Modified", Clock3]],
  ["tag", ["Tag", Tag]],
  ["tags", ["Tags", Tags]],
  ["title", ["Title", Type]],
  ["author", ["Author", UserRound]],
  ["authors", ["Authors", UsersRound]],
  ["aliases", ["Aliases", TextCursorInput]],
  ["alias", ["Alias", TextCursorInput]],
  ["highlightscount", ["Highlights", Highlighter]],
  ["bookid", ["Book ID", Fingerprint]],
  ["id", ["ID", Fingerprint]],
  ["isbn", ["ISBN", BookOpen]],
  ["publisher", ["Publisher", Library]],
  ["language", ["Language", Languages]],
  ["status", ["Status", CircleDashed]],
  ["rating", ["Rating", Star]],
  ["source", ["Source", Link2]],
  ["location", ["Location", MapPin]],
  ["priority", ["Priority", Flag]],
  ["url", ["URL", Globe2]],
  ["spotifylink", ["Spotify", Music2]],
  ["description", ["Description", Quote]],
  ["type", ["Type", FileText]],
]);
const key = (p: Property) =>
  p.path
    .at(-1)!
    .toLowerCase()
    .replace(/[\s_-]/g, "");
const kindle = (p: Property) => p.path.length === 2 && p.path[0] === "kindle-sync";
function describe(p: Property, book: boolean): Meta {
  const name = p.path.at(-1)!;
  const [label, glyph] = labels.get(key(p)) ?? [
    name.slice(0, 1).toUpperCase() + name.slice(1).replace(/[_-]/g, " "),
    typeof p.value === "boolean"
      ? CheckSquare
      : typeof p.value === "number"
        ? Hash
        : Array.isArray(p.value)
          ? List
          : NotebookPen,
  ];
  return [book ? label : [...p.path.slice(0, -1), label].join(" / "), glyph];
}
function tagGlyph(tag: string): LucideIcon {
  const name = tag.replace(/^#/, "").toLowerCase();
  if (/^(?:ay\d\d-\d\d|[a-z]{2,4}\d{4}|courses?$)/.test(name)) return GraduationCap;
  if (/^(?:javascript|typescript|css|golang|java|python|programming)$/.test(name)) return Braces;
  if (/^(?:languagelearning|korean|indonesian|japanese|chinese)$/.test(name)) return Languages;
  if (/^(?:interviewprep|career|work)$/.test(name)) return BriefcaseBusiness;
  if (/^(?:artificial-intelligence|ai|machine-learning)$/.test(name)) return BrainCircuit;
  if (/^(?:backend|databases?|distributed-systems)$/.test(name)) return Server;
  if (/^(?:reading|books?|kindle)$/.test(name)) return BookOpen;
  if (/^(?:flashcards|nus-flashcards)$/.test(name)) return Layers;
  return Hash;
}
function display(p: Property): ReactNode {
  const v = p.value;
  if (v == null || v === "" || (Array.isArray(v) && !v.length))
    return <span {...stylex.props(s.muted)}>Empty</span>;
  if (/^tags?$/.test(key(p)))
    return (Array.isArray(v) ? v : [String(v)]).map((item, i) => {
      const Glyph = tagGlyph(item);
      return (
        <span key={i} {...stylex.props(s.tag)}>
          <LineIcon glyph={Glyph} size={13} />
          <span>{item.replace(/^#/, "")}</span>
        </span>
      );
    });
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string" && /date|created|modified|updated/.test(key(p))) {
    const date = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d:\d\d(?::\d\d)?))?$/.exec(v);
    const legacy = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d) (\d\d)$/.exec(v);
    if (date || legacy) {
      const [, year, month, day, time] = date ?? [
        "",
        legacy![3],
        legacy![2],
        legacy![1],
        legacy![4] + ":" + legacy![5],
      ];
      const mon = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[+month - 1];
      if (mon && +day > 0 && +day <= 31)
        return (
          <>
            {+day} {mon} {year}
            {time && <span {...stylex.props(s.time)}>{time}</span>}
          </>
        );
    }
  }
  return String(v);
}

type Target = { view: () => EditorView | undefined; side?: boolean; readOnly: boolean };
function Value({
  property: p,
  view,
  readOnly,
  label,
}: Target & { property: Property; label: string }) {
  const [draft, setDraft] = useState<string>();
  const [warning, warn] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const original = useRef(p);
  const owner = useRef<EditorView | undefined>(undefined);
  const editing = draft !== undefined;
  useLayoutEffect(() => {
    if (!editing) return;
    const element = input.current;
    if (!element) return;
    element.select();
    // Pane focus changes on pointer-down capture, before the browser blurs
    // the old input. Finish against the original editor while it is live.
    const outside = (e: PointerEvent) => {
      if (e.target !== element) element.blur();
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [editing]);

  const value = p.value;
  const list = Array.isArray(value);
  const asJSON =
    list &&
    value.some(
      (item) => item.includes(",") || item.trim() !== item || !item || item.startsWith("["),
    );
  function start() {
    original.current = p;
    owner.current = view();
    warn("");
    setDraft(list ? (asJSON ? JSON.stringify(value) : value.join(", ")) : String(value ?? ""));
  }
  function finish(text: string) {
    const editor = owner.current;
    if (!editor?.dom.isConnected || editor.state.readOnly || readOnly) {
      setDraft(undefined);
      return;
    }
    if (JSON.stringify(original.current) !== JSON.stringify(p)) {
      warn("This property changed. Reopen it to edit the latest value.");
      setDraft(undefined);
      return;
    }
    let next: Property["value"] = text;
    if (list) {
      if (text.trimStart().startsWith("[")) {
        try {
          next = JSON.parse(text);
        } catch {
          next = null;
        }
        if (!Array.isArray(next) || !next.every((item) => typeof item === "string")) {
          warn("Use a list of strings.");
          return;
        }
      } else
        next = text
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
    } else if (typeof value === "boolean") next = text === "true";
    else if (typeof value === "number") {
      if (!text.trim() || !Number.isFinite(Number(text))) {
        warn("Enter a number.");
        return;
      }
      next = Number(text);
    } else if (value === null && text === "") {
      setDraft(undefined);
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(value)) {
      setDraft(undefined);
      return;
    }
    const source = editor.state.field(header);
    const patch = propertyChange(source, p.path, next, original.current);
    if (
      !patch &&
      !parseFrontmatter(source)?.fields.some(
        (field) => JSON.stringify(field) === JSON.stringify(original.current),
      )
    ) {
      warn("This property changed. Reopen it to edit the latest value.");
      setDraft(undefined);
      return;
    }
    if (!patch) {
      warn("Edit this value in YAML to keep its formatting.");
      return;
    }
    setDraft(undefined);
    warn("");
    editor.dispatch({
      changes: patch,
      annotations: isolateHistory.of("full"),
      userEvent: "input.property",
    });
  }
  const fixed = readOnly || !p.editable;
  const id = ["id", "bookid"].includes(key(p));
  return (
    <div {...stylex.props(s.field)}>
      {fixed ? (
        <span {...stylex.props(s.value, id && s.code)}>{display(p)}</span>
      ) : editing ? (
        <input
          ref={input}
          aria-label={label}
          data-capture=""
          {...stylex.props(s.value, s.input)}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              warn("");
              setDraft(undefined);
            }
            if (e.key === "Enter") {
              e.preventDefault();
              finish(e.currentTarget.value);
            }
          }}
          onBlur={(e) => finish(e.currentTarget.value)}
        />
      ) : (
        <button
          type="button"
          aria-label={"Edit " + label}
          {...stylex.props(s.value, s.editable, id && s.code)}
          onClick={() => {
            if (typeof value === "boolean") {
              original.current = p;
              owner.current = view();
              finish(String(!value));
            } else start();
          }}
        >
          {display(p)}
        </button>
      )}
      {warning && (
        <div role="alert" {...stylex.props(s.warning)}>
          {warning}
        </div>
      )}
    </div>
  );
}
export function Properties({ meta, ...target }: Target & { meta: Frontmatter }) {
  const [fold, toggle] = useState(false),
    [more, expand] = useState(false);
  const { side, view } = target;
  const single = meta.fields.length === 1 && !side;
  const isBook = meta.fields.every(kindle);
  const technical = meta.fields.filter(
    (p) =>
      ["bookid", "id"].includes(key(p)) ||
      p.value === "" ||
      p.value == null ||
      (Array.isArray(p.value) && !p.value.length),
  );
  const main = meta.fields.filter((p) => !technical.includes(p));
  const secondary = main.length ? technical : [];
  const shown = main.length ? main : technical;
  function rows(items: Property[]) {
    return items.map((p) => {
      const [label, Glyph] = describe(p, isBook);
      return (
        <div
          key={JSON.stringify(p.path)}
          {...stylex.props(s.row, single && s.compact, side && s.sideRow)}
        >
          <div {...stylex.props(s.label, side && s.sideLabel)} title={p.path.join(".")}>
            <LineIcon glyph={Glyph} />
            {label}
          </div>
          <Value property={p} label={label} {...target} />
          {single && (
            <button
              type="button"
              aria-label="Show YAML"
              onClick={reveal}
              {...stylex.props(s.action, s.source)}
            >
              <LineIcon glyph={CodeXml} />
            </button>
          )}
        </div>
      );
    });
  }
  function reveal() {
    const editor = view();
    if (!editor?.state.field(header)) return;
    const anchor = editor.state.doc.line(2).from;
    editor.dispatch({
      selection: { anchor },
      effects: EditorView.scrollIntoView(0, { y: "start" }),
    });
    editor.focus();
  }
  return (
    <div
      data-properties={side ? "inspector" : "inline"}
      {...stylex.props(side ? s.panel : s.inline, single && s.simple)}
    >
      {!single && (
        <div {...stylex.props(s.line)}>
          <button
            type="button"
            {...stylex.props(s.action, s.fold)}
            aria-expanded={!fold}
            onClick={() => toggle(!fold)}
          >
            <LineIcon glyph={fold ? ChevronRight : ChevronDown} size={13} />
            {isBook ? "Kindle" : side ? "Frontmatter" : "Properties"}
          </button>
          <button type="button" onClick={reveal} {...stylex.props(s.action, s.source)}>
            <LineIcon glyph={CodeXml} />
            YAML
          </button>
        </div>
      )}
      {!fold && (
        <>
          {rows(shown)}
          {!!secondary.length && (
            <>
              <button
                type="button"
                {...stylex.props(s.action, s.secondary)}
                aria-expanded={more}
                onClick={() => expand(!more)}
              >
                <LineIcon glyph={more ? ChevronDown : ChevronRight} size={12} />
                {more
                  ? "Hide details"
                  : secondary.length === 1
                    ? describe(secondary[0], isBook)[0]
                    : secondary.length + " more properties"}
              </button>
              {more && <div {...stylex.props(s.more)}>{rows(secondary)}</div>}
            </>
          )}
        </>
      )}
    </div>
  );
}
