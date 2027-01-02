import {
  createContext,
  useContext,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { MapPin, Pause, Play, VolumeX } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import type { Photo as OpenPhoto } from "../shell/workspace";
import type { JournalBody, ObjectRef, Photo } from "./model";
import type { Head, Journal } from "./store";
import { elapsed } from "./stream";

const s = stylex.create({
  photos: {
    display: "grid",
    borderRadius: 14,
    overflow: "hidden",
    gridTemplateColumns: "1fr 1fr",
    gap: 2,
    margin: -7,
    backgroundColor: t.canvas,
  },
  single: { gridTemplateColumns: "1fr" },
  withText: { marginBottom: 6, borderBottomLeftRadius: 5, borderBottomRightRadius: 5 },
  thumb: {
    display: "block",
    backgroundColor: t.well,
    position: "relative",
    width: "100%",
    minHeight: 0,
    overflow: "hidden",
    aspectRatio: "1",
  },
  first: { gridColumn: "span 2", aspectRatio: "2" },
  cover: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" },
  blank: {
    display: "grid",
    placeItems: "center",
    color: t.faint,
    position: "absolute",
    inset: 0,
    fontSize: d.small,
  },
  media: {
    display: "flex",
    alignItems: "center",
    textDecoration: "none",
    color: t.ink,
    gap: 12,
    textAlign: "left",
    width: "100%",
    paddingBlock: 6,
  },
  document: {
    alignItems: "flex-start",
    gap: 13,
    paddingBlock: 0,
    ":hover": { "--sheet-lift": "translateY(-2px) rotate(-3deg)" },
  },
  sheet: {
    width: 35,
    height: 45,
    marginTop: 2,
    flexShrink: 0,
    color: t.accent,
    backgroundColor: t.pop,
    borderRadius: 4,
    boxShadow: t.miniShadow,
    "@media (prefers-reduced-motion: no-preference)": {
      transform: "var(--sheet-lift, none)",
      transitionProperty: "transform",
      transitionDuration: d.enter,
      transitionTimingFunction: d.ease,
    },
  },
  place: { gap: 11, paddingBlock: 0 },
  map: {
    display: "grid",
    placeItems: "center",
    position: "relative",
    width: 40,
    height: 40,
    flexShrink: 0,
    borderRadius: 11,
    overflow: "hidden",
    color: t.accent,
    backgroundColor: t.accentSoft,
  },
  streets: { position: "absolute", inset: 0, color: t.canvas },
  pin: { position: "relative", color: t.canvas, fill: t.accent },
  col: { flex: 1, minWidth: 0 },
  detail: {
    color: t.muted,
    fontSize: 12,
    lineHeight: "1.4",
    fontVariantNumeric: "tabular-nums",
    display: "block",
    marginTop: 3,
  },
  title: {
    fontWeight: 600,
    color: t.ink,
    letterSpacing: "-.016em",
    lineHeight: "1.35",
    overflowWrap: "anywhere",
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    textWrap: "pretty",
  },
  summary: {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    lineHeight: "1.39",
    color: t.muted,
    marginTop: 4,
    fontSize: "0.93em",
    overflowWrap: "anywhere",
  },
  audio: { paddingBlock: 0, gap: 11 },
  play: {
    display: "grid",
    placeItems: "center",
    borderRadius: 99,
    color: t.canvas,
    backgroundColor: t.accent,
    width: 31,
    height: 31,
    "@media (pointer:coarse)": { width: 44, height: 44 },
    flexShrink: 0,
    ":disabled": { opacity: 0.48 },
  },
  slider: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    height: 36,
    minWidth: 0,
    flex: 1,
  },
  track: {
    display: "block",
    flex: "1 1 0",
    width: "100%",
    minWidth: 0,
    height: 30,
    overflow: "hidden",
    color: t.accent,
    pointerEvents: "none",
  },
  // The soft edge straddles several peaks, even between the recorded bars.
  // Overscan by its width so the extreme positions are fully dim / fully lit.
  playbackWave: {
    maskImage: "linear-gradient(to right, black calc(50% - 6px), rgba(0,0,0,.5) calc(50% + 6px))",
    maskSize: "calc(200% + 12px) 100%",
    maskRepeat: "no-repeat",
  },
  range: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    margin: 0,
    opacity: 0,
    cursor: "pointer",
    touchAction: "pan-y",
  },

  duration: {
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    fontSize: d.small,
    color: t.muted,
  },
});
export const ViewingJournal = createContext(true);
export type ViewPhoto = (p: OpenPhoto) => void;
export function useURL(blob?: Blob) {
  const [resource, set] = useState<{ blob: Blob; url: string }>();
  if (resource && !blob) set(undefined);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    let active = true;
    queueMicrotask(() => {
      if (active) set({ blob, url });
    });
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return resource?.blob === blob ? resource?.url : undefined;
}

// Keep timestamp, tile and aspect ratio available offline, even if we
// haven't fetched the thumbnail yet. Only load media near the viewport.
function useNear<T extends HTMLElement>() {
  const node = useRef<T>(null);
  const [near, set] = useState(false);
  useEffect(() => {
    const el = node.current;
    if (!el) return;
    const o = new IntersectionObserver((entries) => set(!!entries.at(-1)?.isIntersecting), {
      rootMargin: "400px",
    });
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const visible = useContext(ViewingJournal);
  return { node, near: near && visible };
}
function useMedia(db: Journal, file: ObjectRef, enabled: boolean) {
  const [found, change] = useState<{ id: string; blob?: Blob; failed?: boolean }>();
  const { digest, type, size } = file;
  if (!enabled && found) change(undefined);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = async () => {
      try {
        const blob = await db.object({ digest, type, size });
        if (live) change({ id: digest, blob });
      } catch {
        if (live) change({ id: digest, failed: true });
      }
    };
    const disconnect = db.subscribe((n) => {
      if (n.objects.includes(digest)) void read();
    });
    void read();
    return () => {
      live = false;
      disconnect();
    };
  }, [db, digest, type, size, enabled]);
  return enabled && found?.id === digest ? found : undefined;
}
const nativePhoto = /^image\/(?:png|jpeg|webp|avif|gif)$/;
function Tile({
  db,
  item,
  open,
  wide,
  solo,
}: {
  db: Journal;
  item: Photo;
  open: ViewPhoto;
  wide: boolean;
  solo: boolean;
}) {
  const { node, near } = useNear<HTMLButtonElement>();
  const result = useMedia(db, item.preview, near);
  const [failedURL, bad] = useState<string>();
  const url = useURL(result?.blob),
    failed = !!url && failedURL === url,
    shown = url && !failed;
  const ratio = solo
    ? { aspectRatio: String(Math.max(0.69, Math.min(item.width / item.height, 2.2))) }
    : undefined;
  return (
    <button
      type="button"
      ref={node}
      disabled={!shown}
      style={ratio}
      aria-label={"View " + item.name}
      {...stylex.props(s.thumb, wide && s.first)}
      onClick={async (e) => {
        const source = e.currentTarget.querySelector("img");
        if (!source || !result?.blob) return;
        const full = nativePhoto.test(item.file.type)
          ? await db.object(item.file).catch(() => undefined)
          : undefined;
        if (source.isConnected && source.offsetWidth)
          open({
            type: "image",
            source,
            origin: source.getBoundingClientRect(),
            name: item.name,
            blob: full ?? result.blob,
          });
      }}
    >
      {shown ? (
        <img
          alt={item.name}
          src={url}
          draggable={false}
          decoding="async"
          {...stylex.props(s.cover)}
          onError={() => bad(url)}
        />
      ) : (
        <span {...stylex.props(s.blank)}>
          {failed || result?.failed ? "Preview unavailable" : result ? "Waiting for photo" : ""}
        </span>
      )}
    </button>
  );
}

const wavePosition = (fraction: number) => (1 - Math.min(1, Math.max(0, fraction))) * 100 + "% 0%";

export function Wave({
  levels,
  fraction = 0,
  progress,
}: {
  levels: number[];
  fraction?: number;
  progress?: Ref<SVGSVGElement>;
}) {
  // Keep one fixed path. Only the mask moves during playback.
  const shape = useMemo(() => {
    const count = Math.max(30, levels.length);
    let d = "";
    for (let i = 0; i < count; i++) {
      const value = levels[i - (count - levels.length)] ?? 0;
      const h = Math.max(1, Math.min(26, value * 0.102));
      d += "M" + (i * 5 + 2.5) + " " + (15 - h / 2) + "v" + h;
    }
    return { d, box: "0 0 " + count * 5 + " 30" };
  }, [levels]);
  return (
    <svg
      aria-hidden
      ref={progress}
      {...stylex.props(s.track, !!progress && s.playbackWave)}
      style={progress ? { maskPosition: wavePosition(fraction) } : undefined}
      viewBox={shape.box}
      preserveAspectRatio="none"
      stroke="currentColor"
      fill="none"
      strokeLinecap="round"
      strokeWidth={2.55}
    >
      <path d={shape.d} />
    </svg>
  );
}
type Audio = Extract<JournalBody, { kind: "voice" }>;
export function Clip({ body, blob, failed }: { body: Audio; blob?: Blob; failed?: boolean }) {
  const sound = useRef<HTMLAudioElement>(null);
  const url = useURL(blob);
  const progress = useRef<SVGSVGElement>(null);
  const [active, set] = useState<string>(),
    [current, seek] = useState(0),
    [duration, measure] = useState(body.duration),
    [broken, reject] = useState<string>();
  const bad = !!url && broken === url,
    playing = !!url && active === url;
  // Match the source lifetime. WebKit may report a late error when the
  // previous object URL is revoked while leaving this workspace.
  useEffect(() => {
    const audio = sound.current,
      mask = progress.current;
    if (!audio || !mask || !playing) return;
    let frame = 0;
    const draw = () => {
      mask.style.maskPosition = wavePosition((audio.currentTime * 1000) / Math.max(1, duration));
      if (!audio.paused) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing, duration, url]);
  useEffect(() => {
    const audio = sound.current!;
    const stop = (e: Event) => {
      if (e.target !== audio) audio.pause();
    };
    document.addEventListener("play", stop, true);
    window.addEventListener("damai:journal-stop", stop);
    return () => {
      document.removeEventListener("play", stop, true);
      window.removeEventListener("damai:journal-stop", stop);
      audio.pause();
    };
  }, [url]);
  return (
    <div {...stylex.props(s.media, s.audio)}>
      <audio
        key={url ?? "deferred"}
        ref={sound}
        src={url}
        preload="none"
        onPlay={() => set(url)}
        onLoadStart={() => seek(0)}
        onPause={(e) => {
          const audio = e.currentTarget;
          seek(audio.ended ? 0 : audio.currentTime * 1000);
          set(undefined);
        }}
        onTimeUpdate={(e) => seek(e.currentTarget.currentTime * 1000)}
        onDurationChange={(e) => {
          const n = e.currentTarget.duration;
          if (Number.isFinite(n) && n > 0) measure(n * 1000);
        }}
        onEnded={() => {
          seek(0);
          set(undefined);
        }}
        onError={() => reject(url)}
      />
      <button
        {...stylex.props(s.play)}
        aria-label={playing ? "Pause recording" : "Play recording"}
        disabled={!url || bad}
        onClick={() => {
          const a = sound.current!;
          if (playing) a.pause();
          else
            void a.play().catch((e) => {
              if (e.name !== "AbortError") reject(url);
            });
        }}
      >
        {bad || failed ? (
          <VolumeX size={17} />
        ) : playing ? (
          <Pause size={14} fill="currentColor" />
        ) : (
          <Play size={14} fill="currentColor" />
        )}
      </button>
      <div {...stylex.props(s.slider)}>
        <Wave progress={progress} levels={body.peaks} fraction={current / Math.max(1, duration)} />
        <input
          type="range"
          {...stylex.props(s.range)}
          aria-label="Recording position"
          min={0}
          max={duration}
          step={10}
          aria-valuetext={elapsed(current)}
          disabled={!url || bad}
          value={Math.min(duration, current)}
          onChange={(e) => {
            const ms = e.currentTarget.valueAsNumber;
            sound.current!.currentTime = ms / 1000;
            seek(ms);
          }}
        />
      </div>
      <span {...stylex.props(s.duration)} style={{ minWidth: elapsed(duration).length + "ch" }}>
        {bad || failed ? "Unavailable" : elapsed(playing || current > 0 ? current : duration)}
      </span>
    </div>
  );
}
function Voice({ db, body }: { db: Journal; body: Audio }) {
  const { node, near } = useNear<HTMLDivElement>();
  const file = useMedia(db, body.file, near);
  return (
    <div ref={node}>
      <Clip body={body} blob={file?.blob} failed={file?.failed} />
    </div>
  );
}

type Location = Extract<JournalBody, { kind: "place" }>;
export function Place({ body }: { body: Location }) {
  const { latitude, longitude, label } = body;
  const params = new URLSearchParams({
    ll: latitude + "," + longitude,
    q: label || "Pinned location",
  });
  return (
    <a
      {...stylex.props(s.media, s.place)}
      href={"https://maps.apple.com/?" + params}
      rel="noopener noreferrer"
      target="_blank"
      data-external=""
      aria-label="Open in Apple Maps"
    >
      <span {...stylex.props(s.map)} aria-hidden>
        <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" {...stylex.props(s.streets)}>
          <path d="M26 -3 8 43 M-2 6 42 27" strokeWidth="5" />
          <path d="M-2 28 42 8 M9 -3 31 43" strokeWidth="2" />
        </svg>
        <MapPin size={22} strokeWidth={1.8} {...stylex.props(s.pin)} />
      </span>
      <span {...stylex.props(s.col)}>
        <span {...stylex.props(s.title)}>{label || "Pinned location"}</span>
        <span {...stylex.props(s.detail)}>
          {latitude.toFixed(5)}, {longitude.toFixed(5)}
        </span>
      </span>
    </a>
  );
}

export const Attachment = memo(function Attachment({
  db,
  head,
  open,
  edit,
}: {
  db: Journal;
  head: Head;
  open: ViewPhoto;
  edit: (head: Head) => void;
}) {
  const b = head.event.body;
  switch (b.kind) {
    case "text":
      return null;
    case "photos":
      return (
        <div {...stylex.props(s.photos, b.photos.length === 1 && s.single, !!b.text && s.withText)}>
          {b.photos.map((item, i) => (
            <Tile
              key={item.preview.digest + i}
              db={db}
              item={item}
              solo={b.photos.length === 1}
              wide={b.photos.length > 1 && b.photos.length % 2 === 1 && i === 0}
              open={open}
            />
          ))}
        </div>
      );
    case "place":
      return <Place body={b} />;
    case "voice":
      return <Voice db={db} body={b} />;
    case "document":
      return (
        <button
          {...stylex.props(s.media, s.document)}
          onClick={() => edit(head)}
          aria-label={"Open " + b.title}
        >
          <svg
            aria-hidden
            viewBox="0 0 35 45"
            fill="none"
            strokeLinecap="round"
            {...stylex.props(s.sheet)}
          >
            <path d="M7 9h13" stroke="currentColor" strokeWidth="2.3" />
            <path
              d="M7 16h21M7 21h21M7 26h15M7 31h21M7 36h11"
              stroke="var(--muted)"
              strokeOpacity=".34"
              strokeWidth="1.4"
            />
          </svg>
          <span {...stylex.props(s.col)}>
            <span {...stylex.props(s.title)}>{b.title}</span>
            {b.text && <span {...stylex.props(s.summary)}>{b.text}</span>}
          </span>
        </button>
      );
  }
});
