import { Popover } from "@base-ui/react/popover";
import {
  ArrowUpRight,
  Link2,
  Search,
  AlignLeft,
  AlignJustify,
  Check,
  ChevronDown,
  ChevronLeft,
  BookOpen,
  RotateCcw,
  Minus,
  Plus,
  MoveHorizontal,
  BetweenVerticalStart,
  Pilcrow,
  ALargeSmall,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { Sheet, useCompact } from "../surface";
import { copyLink } from "./ArticleLinks";
import { useReadingBar } from "../useReadingBar";
import {
  afterScrollInput,
  capturePlace,
  resumePlace,
  type Position,
} from "../place";
import { useArticleGallery } from "../ArticleGallery";
import { PassageLayer } from "../Passages";
import { useStudyHighlights } from "./useStudyHighlights";
import type { Annotation } from "../annotations";
import { useTypeset, followFootnote } from "../typeset";
import {
  Themes,
  ThemeChoices,
  modes,
  palettes,
  type PaletteName,
  type Mode,
} from "./Themes";
import { ArticleFind, type Jump } from "./ArticleFind";
import "./study.css";
import "./themes.css";

export type Sample = {
  id: string;
  url: string;
  title: string;
  byline?: string;
};

const faces = {
  Charter: 'Charter, "Bitstream Charter", Georgia, serif',
  Iowan: '"Iowan Old Style", "Sitka Text", Palatino, serif',
  Georgia: "Georgia, serif",
  Baskerville: 'Baskerville, "Baskerville Old Face", "Times New Roman", serif',
  Palatino: 'Palatino, "Palatino Linotype", "Book Antiqua", serif',
  Geist: "var(--ui)",
  System: "system-ui, sans-serif",
};
const sliders = [
  ["gutter", "Margins", 12, 48, 1, "px", MoveHorizontal],
  ["width", "Width", 440, 800, 8, "px", MoveHorizontal],
  ["leading", "Line height", 1.25, 1.95, 0.01, "", BetweenVerticalStart],
  ["gap", "Paragraph", 4, 40, 1, "px", Pilcrow],
  ["tracking", "Tracking", -0.03, 0.03, 0.001, "%", ALargeSmall],
] as const;
type Style = Record<(typeof sliders)[number][0], number> & {
  size: number;
  face: keyof typeof faces;
  justify: boolean;
};
const defaults: Record<string, Style> = {
  Essay: {
    face: "Charter",
    size: 18,
    width: 544,
    gutter: 22,
    leading: 1.48,
    gap: 22,
    tracking: 0,
    justify: false,
  },
  Book: {
    face: "Iowan",
    size: 20,
    width: 608,
    gutter: 24,
    leading: 1.57,
    gap: 15,
    tracking: -0.005,
    justify: false,
  },
  Daily: {
    face: "Geist",
    size: 17,
    width: 608,
    gutter: 21,
    leading: 1.5,
    gap: 21,
    tracking: -0.011,
    justify: false,
  },
  Folio: {
    face: "Baskerville",
    size: 21,
    width: 584,
    gutter: 24,
    leading: 1.44,
    gap: 7,
    tracking: 0,
    justify: false,
  },
  Dispatch: {
    face: "Georgia",
    size: 18,
    width: 600,
    gutter: 19,
    leading: 1.47,
    gap: 15,
    tracking: -0.007,
    justify: false,
  },
  Manual: {
    face: "System",
    size: 17,
    width: 656,
    gutter: 22,
    leading: 1.55,
    gap: 18,
    tracking: -0.014,
    justify: false,
  },
};
export const names = Object.keys(defaults);
const key = "arctic:typography:v1";
// Earlier versions stored every preset on first open, including the
// untouched default. Migrate those once, leaving adjusted settings alone.
function unchanged(style: Style, preset: Style) {
  return (Object.keys(preset) as (keyof Style)[]).every(
    (field) => style[field] === preset[field],
  );
}
function restore(raw: string | null) {
  const styles = { ...defaults };
  const fallback = {
    name: "Daily",
    styles,
    mode: "Auto" as Mode,
    palette: "Original" as PaletteName,
    autoHide: true,
    compact: false,
    resume: true,
    excerpts: true,
  };
  try {
    const saved = JSON.parse(raw ?? "null");
    if (!saved) return fallback;
    const legacy = !saved.styles?.Daily;
    const selected = saved.name === "Sans" ? "Daily" : saved.name;
    if (legacy && saved.styles?.Sans) {
      const oldSans = {
        ...defaults.Daily!,
        width: 648,
        gutter: 18,
        leading: 1.58,
        gap: 19,
        tracking: -0.012,
      };
      if (!unchanged(saved.styles.Sans, oldSans))
        saved.styles.Daily = saved.styles.Sans;
    }
    // Keep edits to older presets when new themes are added.
    for (const name of names) {
      const v = { gutter: defaults[name]!.gutter, ...saved.styles?.[name] };
      if (
        Number.isInteger(v.size) &&
        v.size >= 15 &&
        v.size <= 26 &&
        Object.hasOwn(faces, v.face) &&
        typeof v.justify === "boolean" &&
        sliders.every(
          ([field, , min, max]) =>
            Number.isFinite(v[field]) && v[field] >= min && v[field] <= max,
        )
      )
        styles[name] = v;
    }
    const oldDefault =
      legacy &&
      selected === "Folio" &&
      unchanged(styles.Folio!, defaults.Folio!);
    return {
      autoHide: saved.autoHide !== false,
      compact: saved.compact === true,
      resume: saved.resume !== false,
      excerpts: saved.excerpts !== false,
      styles,
      name:
        oldDefault || !names.includes(selected)
          ? fallback.name
          : String(selected),
      palette: palettes.includes(saved.palette)
        ? (saved.palette as PaletteName)
        : fallback.palette,
      mode: modes.includes(saved.mode) ? (saved.mode as Mode) : fallback.mode,
    };
  } catch {
    return fallback;
  }
}

function Controls({
  themes,
  name,
  value,
  change,
}: {
  name: string;
  value: Style;
  change: (v: Style) => void;
  themes?: Parameters<typeof Themes>[0];
}) {
  const [showThemes, switchPanel] = useState(false);
  const [open, setOpen] = useState(false);
  const compact = useCompact();
  const panel = (
    <>
      {" "}
      {themes && (
        <div className="reader-sections" role="group" aria-label="Appearance">
          <button aria-pressed={!showThemes} onClick={() => switchPanel(false)}>
            Type
          </button>
          <button aria-pressed={showThemes} onClick={() => switchPanel(true)}>
            Themes
          </button>
        </div>
      )}
      {themes && showThemes ? (
        <ThemeChoices {...themes} />
      ) : (
        <TypeEditor name={name} value={value} change={change} />
      )}
    </>
  );
  if (compact && themes && location.protocol !== "file:")
    return (
      <>
        <button
          className="study-aa"
          aria-label="Typography"
          aria-expanded={open}
          onClick={() => {
            switchPanel(false);
            setOpen(true);
          }}
        >
          Aa
        </button>
        <Sheet
          isOpen={open}
          onOpenChange={setOpen}
          title="Typography"
          dim={false}
          snapPoints={["min(46dvh, 100%)"]}
        >
          <div
            className={
              "study-menu type-sheet reader-options " +
              (showThemes ? "theme-menu" : "type-palette")
            }
          >
            {panel}
          </div>
        </Sheet>
      </>
    );
  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (open) switchPanel(false);
      }}
    >
      <Popover.Trigger className="study-aa" aria-label="Typography">
        Aa
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          positionMethod="fixed"
          align="end"
          collisionPadding={14}
          sideOffset={6}
          className="study-layer"
        >
          <Popover.Popup
            className={
              showThemes
                ? "study-menu theme-menu reader-options"
                : "study-menu type-palette reader-options"
            }
            aria-label="Typography"
          >
            {panel}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function TypeEditor({
  inline = false,
  name,
  value,
  change,
}: {
  inline?: boolean;
  name: string;
  value: Style;
  change: (v: Style) => void;
}) {
  const [viewport, resize] = useState(
    () => document.documentElement.clientWidth,
  );
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() =>
      resize(document.documentElement.clientWidth),
    );
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, []);
  const [choosing, choose] = useState(false);
  const switcher = useRef<HTMLButtonElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const faceName = (face: string) =>
    face === "Iowan" ? "Iowan Old Style" : face;
  const reset = (
    <button
      className="type-reset"
      aria-label="Reset"
      title={"Reset " + name}
      onClick={() => change(defaults[name]!)}
    >
      <RotateCcw size={15} />
    </button>
  );
  function toggle(open: boolean) {
    choose(open);
    requestAnimationFrame(() =>
      (open
        ? choices.current?.querySelector<HTMLButtonElement>(
            '[aria-pressed="true"]',
          )
        : switcher.current
      )?.focus({ preventScroll: true }),
    );
  }
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Escape" && choosing) {
          e.preventDefault();
          e.stopPropagation();
          toggle(false);
        }
      }}
    >
      {!inline && (
        <div className="type-heading">
          <button
            className="type-switch"
            ref={switcher}
            aria-expanded={choosing}
            aria-label="Typeface"
            onClick={() => toggle(!choosing)}
          >
            <span style={{ fontFamily: faces[value.face] }}>
              {faceName(value.face)}
            </span>
            <ChevronDown size={16} />
          </button>
          {reset}
        </div>
      )}
      {(inline || choosing) && (
        <div className="type-faces" ref={choices}>
          {(Object.keys(faces) as Style["face"][]).map((face) => (
            <button
              key={face}
              style={{ fontFamily: faces[face] }}
              aria-pressed={value.face === face}
              onClick={() => {
                change({ ...value, face });
                if (!inline) toggle(false);
              }}
            >
              {inline && face === "Iowan" ? "Iowan" : faceName(face)}
              {!inline && value.face === face && <Check size={16} />}
            </button>
          ))}
          {inline && reset}
        </div>
      )}
      {(inline || !choosing) && (
        <div className="type-tuning">
          <div className="type-actions">
            <div className="type-size">
              <button
                disabled={value.size <= 15}
                aria-label="Smaller text"
                onClick={() => change({ ...value, size: value.size - 1 })}
              >
                <Minus size={16} />
              </button>
              <output aria-label="Text size">
                {value.size}
                <span>px</span>
              </output>
              <button
                disabled={value.size >= 26}
                aria-label="Larger text"
                onClick={() => change({ ...value, size: value.size + 1 })}
              >
                <Plus size={16} />
              </button>
            </div>
            <div className="type-align">
              {[AlignLeft, AlignJustify].map((Icon, i) => (
                <button
                  key={i}
                  aria-label={i ? "Justify" : "Left"}
                  aria-pressed={value.justify === !!i}
                  onClick={() => change({ ...value, justify: !!i })}
                >
                  <Icon size={17} />
                </button>
              ))}
            </div>
          </div>
          {sliders.map(([field, label, min, limit, step, unit, Icon]) => {
            if (field === (viewport < 600 ? "width" : "gutter")) return null;
            const max =
              field === "width"
                ? Math.min(limit, Math.floor((viewport - 64) / step) * step)
                : limit;
            const val = Math.min(value[field], max);
            return (
              <label key={field} className="type-adjust">
                <Icon size={16} />
                <span>{label}</span>
                <input
                  aria-label={label}
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={val}
                  style={
                    {
                      "--at": ((val - min) / (max - min)) * 100 + "%",
                    } as CSSProperties
                  }
                  onChange={(e) =>
                    change({ ...value, [field]: e.target.valueAsNumber })
                  }
                />
                <output>
                  {field === "tracking"
                    ? +(val * 100).toFixed(1)
                    : field === "leading"
                      ? val.toFixed(2)
                      : val}
                  <span>{unit}</span>
                </output>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
function Picker({
  items,
  current,
  select,
}: {
  items: Sample[];
  current: string;
  select: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="study-pick" aria-label="Choose article">
        <BookOpen size={17} />
        <span>Articles</span>
        <ChevronDown size={13} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          positionMethod="fixed"
          align="start"
          sideOffset={6}
          className="study-layer"
        >
          <Popover.Popup
            className="study-menu study-list"
            aria-label="Articles"
          >
            {items.map((a) => (
              <button
                key={a.id}
                aria-current={a.id === current}
                onClick={() => {
                  select(a.id);
                  setOpen(false);
                }}
              >
                <span>
                  {a.title}
                  <small>{host(a)}</small>
                </span>
                {a.id === current && <Check size={16} />}
              </button>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
const host = (a: Sample) => new URL(a.url).hostname.replace(/^www\./, "");

type Library = {
  missing?: React.ReactNode;
  opening?: (body: string) => React.ReactNode;
  feature?: boolean;
  backLabel?: string;
  back: () => void;
  place?: Position;
  resume?: Position;
  save?: (place: Position) => void;
  tracking?: (finding: boolean) => React.ReactNode;
  jump?: Jump;
  lookup: React.RefObject<Position | null>;
  passage?: string;
  marks?: ReturnType<typeof useStudyHighlights>;
  actions: (
    highlights: Annotation[],
    reveal: (id: string) => void,
  ) => React.ReactNode;
  after: React.ReactNode;
};

function Page({
  finding,
  stopFinding,
  ready,
  marks,
  reveal,
  library,
  sample,
  read,
  width,
}: {
  finding: boolean;
  stopFinding: () => void;
  ready: (loaded: boolean) => void;
  sample: Sample;
  read: (id: string) => Promise<string>;
  width: number;
  marks: ReturnType<typeof useStudyHighlights>;
  reveal?: { id: string };
  library?: Library;
}) {
  const [body, setBody] = useState<string | null>();
  const ink = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(false);
  const prose = useRef<HTMLDivElement>(null);
  // A new page samples the checkpoint once. Changing fonts or receiving
  // a newer checkpoint must not move a page that is already open.
  const initial = useRef(library);
  const notes = useTypeset(prose, body ?? undefined, !!library?.feature);
  const gallery = useArticleGallery(prose, body ?? undefined);
  const [attempt, retry] = useState(0);
  const load = useEffectEvent(read);
  const missing = !!library?.missing;
  useEffect(() => {
    if (missing) return;
    let current = true;
    load(sample.id).then(
      (html) => {
        if (current) setBody(html);
      },
      () => {
        if (current) setBody(null);
      },
    );
    return () => {
      current = false;
    };
  }, [sample.id, attempt, missing]);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [sample.id]);
  useLayoutEffect(() => {
    const entry = initial.current;
    if (!entry?.save || !body) return;
    const persist = entry.save;
    const saved = entry.resume ?? entry.place;
    let stop: (() => void) | undefined;
    let last: number | null = entry.passage ? null : window.scrollY;
    const cancel =
      last === null
        ? afterScrollInput(() => {
            last = window.scrollY;
          })
        : undefined;
    if (saved && (entry.resume || (!entry.passage && saved.progress > 0.02))) {
      stop = resumePlace(saved.progress, saved, () => {
        if (last !== null) last = window.scrollY;
      });
    }
    const save = () => {
      if (
        window.scrollY === last ||
        last === null ||
        document.documentElement.scrollHeight <= window.innerHeight
      )
        return;
      last = window.scrollY;
      persist(capturePlace());
    };
    window.addEventListener("pagehide", save);
    return () => {
      stop?.();
      cancel?.();
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [body]);
  useLayoutEffect(() => {
    if (body) {
      performance.mark("arctic:text");
      ready(true);
    }
  }, [body, ready]);
  useLayoutEffect(() => {
    // Reserve both gutters even if only the right one carries notes.
    const measure = () =>
      setRoom(
        document.documentElement.clientWidth >= width + 2 * (24 + 160 + 24),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, [width]);
  return (
    <article className="article study-sheet" {...gallery.events}>
      {gallery.viewer}
      <div
        className="text-pen-layer passage-ink"
        ref={ink}
        aria-hidden="true"
      />
      <h1>{sample.title}</h1>
      <div className="study-source">
        {sample.byline && <span>{sample.byline}</span>}
        <a
          href={sample.url}
          target="_blank"
          rel="noreferrer"
          title="Open original"
        >
          {host(sample)} <ArrowUpRight size={13} aria-hidden />
        </a>
        {library && (
          <button
            className="source-copy"
            aria-label="Copy link"
            title="Copy link"
            onClick={() => void copyLink(sample.url)}
          >
            <Link2 size={16} />
          </button>
        )}
      </div>
      {body && library?.opening?.(body)}
      {library?.missing ??
        (body === undefined ? (
          <p role="status">Opening…</p>
        ) : body === null ? (
          <div className="missing">
            <p role="alert">This copy could not be opened.</p>
            <button
              type="button"
              className="button"
              onClick={() => {
                setBody(undefined);
                retry((count) => count + 1);
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          <div
            ref={prose}
            className="prose"
            dangerouslySetInnerHTML={{ __html: body }}
            onClick={followFootnote}
          />
        ))}
      {body && library?.after}
      <PassageLayer
        {...marks}
        article={sample}
        ink={ink}
        prose={prose}
        ready={!!body}
        reveal={reveal}
        footnotes={notes}
        marginRoom={room}
      />
      {/* Sample the opening position after PassageLayer has placed the quote. */}
      {body && library?.tracking?.(finding)}
      {body && finding && library && (
        <ArticleFind
          prose={prose}
          previous={library.lookup}
          jump={library.jump}
          close={stopFinding}
        />
      )}
    </article>
  );
}

// Settings and reader tabs share one browser preference. A background tab
// must not replace someone else's appearance or another theme's edits.
type Preferences = ReturnType<typeof restore>;
let cached: { raw: string | null; prefs: Preferences } | undefined;
let temporary = false;
const preferenceEvent = "arctic:study:preferences";
function snapshot() {
  let raw = null;
  try {
    if (temporary && cached) return cached.prefs;
    raw = localStorage.getItem(key);
  } catch {
    temporary = true;
  }
  if (!cached || raw !== cached.raw) cached = { raw, prefs: restore(raw) };
  return cached.prefs;
}
function subscribe(refresh: () => void) {
  const events = ["storage", "focus", preferenceEvent];
  // WebKit can share local file storage without delivering a storage event.
  if (location.protocol === "file:") events.push("pointerdown");
  for (const type of events) window.addEventListener(type, refresh, true);
  return () => {
    for (const type of events) window.removeEventListener(type, refresh, true);
  };
}
function commit(prefs: Preferences) {
  const raw = JSON.stringify(prefs);
  try {
    localStorage.setItem(key, raw);
  } catch {
    temporary = true;
  }
  cached = { raw, prefs };
  window.dispatchEvent(new Event(preferenceEvent));
}

export function useStudyPreferences() {
  const prefs = useSyncExternalStore(subscribe, snapshot);
  const { name, styles } = prefs;
  const style = styles[name]!;
  useEffect(() => {
    const latest = snapshot();
    if (!cached?.raw) commit(latest);
  }, []);
  function change(patch: Partial<Omit<Preferences, "styles">>) {
    commit({ ...snapshot(), ...patch });
  }
  function setStyle(next: Style) {
    const latest = snapshot();
    const merged = { ...latest.styles[name]! };
    for (const field of Object.keys(next) as (keyof Style)[]) {
      if (next[field] !== style[field] || next === defaults[name])
        Object.assign(merged, { [field]: next[field] });
    }
    commit({ ...latest, styles: { ...latest.styles, [name]: merged } });
  }
  return { prefs, style, change, setStyle, temporary };
}
export type StudyPreferences = ReturnType<typeof useStudyPreferences>;

export function readingStyle(v: Style) {
  return {
    "--reading-font": faces[v.face],
    "--reading-size": v.size + "px",
    "--reading-leading": v.leading,
    "--measure": v.width + "px",
    "--phone-inset": v.gutter + "px",
    "--para": v.gap + "px",
    "--tracking": v.tracking + "em",
    "--alignment": v.justify ? "justify" : "left",
  } as CSSProperties;
}
type StudyProps = {
  scope?: string;
  library?: Library;
  articles: Sample[];
  read: (id: string) => Promise<string>;
};
export function Study(props: StudyProps) {
  const preferences = useStudyPreferences();
  return <StudyReader {...props} preferences={preferences} />;
}
export function StudyReader({
  scope = "offline",
  articles,
  read,
  library,
  preferences,
}: StudyProps & { preferences: StudyPreferences }) {
  const [id, select] = useState(() =>
    new URLSearchParams(location.search).get("article"),
  );
  const sample = articles.find((a) => a.id === id) ?? articles[0]!;
  const local = useStudyHighlights(library?.marks ? null : scope, sample);
  const marks = library?.marks ?? local;
  const [reveal, setReveal] = useState<{ id: string } | undefined>(() =>
    library?.passage && !library.resume && !library.passage.startsWith("note:")
      ? { id: library.passage }
      : undefined,
  );
  const {
    prefs: { name, mode, autoHide },
    style: v,
    change,
    setStyle,
  } = preferences;
  // A tab switch restores the article before the bar samples scroll
  // direction. The automatic jump is not a downward reading gesture.
  const [finding, find] = useState(!!library?.jump);
  const [initialJump, forget] = useState(library?.jump);
  const [loaded, setLoaded] = useState(false);
  const bar = useReadingBar<HTMLElement>(
    sample.id,
    false,
    autoHide && (!library?.resume || loaded) && !finding,
  );
  const hasLibrary = !!library;
  useLayoutEffect(() => {
    const nav = bar.current;
    const title = nav?.nextElementSibling?.querySelector("h1");
    if (!hasLibrary || !title || !nav) return;
    const observe = new IntersectionObserver(
      ([entry]) => {
        if (entry)
          nav.toggleAttribute(
            "data-title",
            entry.boundingClientRect.bottom <= nav.offsetHeight,
          );
      },
      { rootMargin: "-" + nav.offsetHeight + "px 0px 0px" },
    );
    observe.observe(title);
    return () => observe.disconnect();
  }, [bar, sample.id, hasLibrary]);
  const anchor = useRef<{ node: Element; top: number } | null>(null);
  function update(next: string, style?: Style) {
    // Keep the first visible block in place through typography changes.
    if (scrollY > 60 && (style || next !== name)) {
      const node = Array.from(
        document.querySelectorAll(".study-sheet .prose :is(p,pre,li,h2,h3)"),
      ).find((n) => n.getBoundingClientRect().bottom > 72);
      if (node)
        anchor.current = { node, top: node.getBoundingClientRect().top };
    }
    if (style) setStyle(style);
    else change({ name: next });
  }
  useLayoutEffect(() => {
    const held = anchor.current;
    if (held?.node.isConnected)
      window.scrollBy(0, held.node.getBoundingClientRect().top - held.top);
    anchor.current = null;
  }, [v]);
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      library &&
      loaded &&
      !e.defaultPrevented &&
      !e.altKey &&
      !document.querySelector("dialog[open],.study-menu,.passage-bar") &&
      (((e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "f") ||
        (e.key === "/" &&
          !(e.target as Element).closest("input,textarea,[contenteditable]")))
    ) {
      e.preventDefault();
      find(true);
      const field = document.querySelector<HTMLInputElement>(
        ".article-find input",
      );
      field?.focus({ preventScroll: true });
      field?.select();
      return;
    }
    if (
      library &&
      loaded &&
      !e.defaultPrevented &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      ["-", "+", "="].includes(e.key) &&
      !(e.target as Element).closest(
        "input,textarea,select,[contenteditable],[role=dialog]",
      ) &&
      !document.querySelector(
        "dialog[open],.article-find,.detent-sheet-overlay",
      )
    ) {
      e.preventDefault();
      const size = v.size + (e.key === "-" ? -1 : 1);
      if (size >= 15 && size <= 26) update(name, { ...v, size });
      return;
    }
    const next = names[Number(e.key) - 1];
    if (
      next &&
      !e.defaultPrevented &&
      !e.metaKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !(e.target as Element).closest("input,select,textarea,[contenteditable]")
    )
      update(next);
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => shortcut(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const themes = {
    name,
    names,
    mode,
    select: update,
    changeMode: (mode: Mode) => change({ mode }),
  };
  return (
    <main
      className="type-study"
      data-edition={name}
      data-palette={preferences.prefs.palette}
      data-colour={mode}
      style={readingStyle(v)}
    >
      <nav
        ref={bar}
        aria-label={library ? "Reading controls" : "Reading comparison"}
        className="study-bar"
      >
        {library ? (
          <button
            className="study-pick"
            aria-label={library.backLabel ?? "Back to library"}
            onClick={library.back}
          >
            <ChevronLeft size={17} />
            <span>{library.backLabel ?? "Library"}</span>
          </button>
        ) : (
          <Picker items={articles} current={sample.id} select={select} />
        )}
        {library ? (
          <span className="running-title" aria-hidden="true">
            {sample.title}
          </span>
        ) : (
          <Themes {...themes} />
        )}
        <div className="study-tools">
          {library && (
            <button
              type="button"
              disabled={!loaded}
              aria-label="Find in article"
              title="Find in article"
              onClick={() => {
                find(true);
                document
                  .querySelector<HTMLInputElement>(".article-find input")
                  ?.focus({ preventScroll: true });
              }}
            >
              <Search size={18} />
            </button>
          )}
          <Controls
            themes={library ? themes : undefined}
            name={name}
            value={v}
            change={(s) => update(name, s)}
          />
          {library?.actions(marks.annotations, (id) => setReveal({ id }))}
        </div>
      </nav>
      <Page
        finding={finding}
        stopFinding={() => {
          forget(undefined);
          find(false);
        }}
        ready={setLoaded}
        marks={marks}
        reveal={reveal}
        library={library && { ...library, jump: initialJump }}
        key={sample.id}
        sample={sample}
        read={read}
        width={v.width}
      />
    </main>
  );
}
