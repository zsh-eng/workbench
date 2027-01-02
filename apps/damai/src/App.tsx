import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  memo,
  useRef,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { X } from "lucide-react";
import { NativeSidebar } from "./shell/NativeSidebar";
import { Drawer } from "./shell/Drawer";
import { Phone } from "./shell/Phone";
import { plugin, unavailable } from "./plugins";
import { usePluginEnabled } from "./pluginPreferences";
import { syncNativeBindings } from "./design/bindings";
import { android, applePalette, appleSidebar } from "./design/platform";
import { bridge, d, t, night, tonal, tonalNight, phoneType } from "./design/tokens.stylex";
import { Button, Icon, Keys, ui } from "./design/ui";
import { displayName } from "./vault/records";
import type { Controller } from "./shell/controller";
import { Divider, Panes } from "./shell/Panes";
import { Sidebar } from "./shell/Sidebar";
import { Inspector } from "./shell/Inspector";
import { Lightbox } from "./shell/Lightbox";
import { destination, Layers } from "./shell/Layer";
import { defaultRail, type State } from "./shell/workspace";

const loadJournal = plugin(
  "journal",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("./journal/Journal"),
);
const Guides = lazy(
  plugin("guides", () =>
    import("./guides/Guides").catch(() => ({
      default: function Failed({ c }: { c: Controller }) {
        useLayoutEffect(() => {
          c.w.update({ guide: undefined });
          c.w.notify("Couldn’t open Guides. Try reloading Damai.", true);
        }, [c]);
        return <></>;
      },
    })),
  ),
);

// Keep the code split and the mounted workspace after first use. A tab
// change shouldn't wait for a Suspense fallback's minimum display time.
function useJournal(c: Controller, requested: boolean) {
  const [screen, ready] = useState<typeof import("./journal/Journal")>();
  useLayoutEffect(() => {
    if (!requested || screen) return;
    let live = true;
    void loadJournal().then(
      (module) => {
        if (live) ready(module);
      },
      () => {
        if (live) {
          c.run("journal.notes");
          c.w.notify("Couldn’t open Journal. Try reloading Damai.", true);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [c, requested, screen]);
  return screen;
}

const rise = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(5px)" },
  to: { opacity: 1, transform: "translateY(0)" },
});
const s = stylex.create({
  window: {
    paddingTop: "env(safe-area-inset-top)",
    paddingLeft: "env(safe-area-inset-left)",
    paddingRight: "env(safe-area-inset-right)",
    display: "flex",
    flexDirection: "row",
  },
  parked: { visibility: "hidden", pointerEvents: "none" },
  panels: { display: "flex", alignItems: "stretch", flex: "1 1 0", minWidth: 0, minHeight: 0 },
  content: { position: "relative", display: "flex", flex: "1 1 0", minWidth: 0 },
  rail: { flexShrink: 0, position: "relative", minHeight: 0 },
  status: {
    position: "absolute",
    insetInlineStart: "50%",
    transform: "translateX(-50%)",
    bottom: "max(24px,env(safe-area-inset-bottom))",
    maxWidth: "min(560px,95%)",
    zIndex: 30,
  },
  phoneStatus: {
    bottom: "calc(var(--chrome-bottom,70px) + env(safe-area-inset-bottom) + 12px)",
    width: "max-content",
  },
  note: {
    display: "flex",
    alignItems: "center",
    paddingInline: 12,
    paddingBlock: 7,
    gap: 10,
    flexWrap: "wrap",
    borderRadius: d.l,
    fontSize: d.ui,
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    animationName: rise,
    animationDuration: d.enter,
    animationTimingFunction: d.ease,
  },
  leader: {
    position: "absolute",
    bottom: 22,
    right: 24,
    zIndex: 16,
    width: 255,
    padding: 13,
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    borderRadius: d.l,
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    gap: 8,
    fontSize: d.small,
    animationName: rise,
    animationDuration: d.enter,
    animationTimingFunction: d.ease,
  },
  drop: {
    position: "absolute",
    pointerEvents: "none",
    inset: 10,
    backgroundColor: t.accentSoft,
    borderRadius: d.xl,
    zIndex: 20,
    display: "grid",
    placeContent: "center",
    boxShadow: "inset 0 0 0 2px var(--ring)",
  },
  gap: { gap: 7 },
  loose: { maxWidth: "42ch", overflowWrap: "anywhere" },
});
function useDark() {
  const [query] = useState(() => matchMedia("(prefers-color-scheme:dark)"));
  const [dark, theme] = useState(() => query.matches);
  useEffect(() => {
    const changed = () => theme(query.matches);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, [query]);
  return dark;
}
// In a WKWebView, UIKeyboardLayoutGuide changes the host bounds. In an
// Android edge-to-edge activity, adjustResize can do the same. A focus
// change alone must never move a target between pointer-down and -up.
function useHostKeyboard() {
  const [up, set] = useState(false);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    let width = window.innerWidth,
      baseline = window.innerHeight;
    const resize = () => {
      if (viewport && viewport.scale !== 1) return;
      const height = window.innerHeight;
      if (Math.abs(window.innerWidth - width) > 40) {
        width = window.innerWidth;
        baseline = height;
      }
      if (height > baseline) baseline = height;
      const lower = baseline - height > 108;
      if (!lower && !document.activeElement?.matches("textarea,input,[contenteditable=true]"))
        baseline = height;
      set(lower);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  return up;
}
function useViewport() {
  const [keyboard, shown] = useState(false);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    // On iOS the WKWebView already follows UIKeyboardLayoutGuide. Applying
    // visualViewport offsets here as well moves the sheet twice during focus.
    if (!viewport || window.damaiNative?.platform === "ios") return;
    function update() {
      if (!viewport || viewport.scale !== 1) return;
      const root = document.documentElement;
      const visible = viewport.height < window.innerHeight - 110;
      root.style.setProperty("--screen", viewport.height + "px");
      root.style.setProperty("--keyboard-offset", viewport.offsetTop + "px");
      shown(visible);
    }
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return keyboard;
}
function SyncFailure({ c }: { c: Controller }) {
  const { sync } = c.w;
  const { phase, message } = useSyncExternalStore(sync.subscribe, sync.snapshot);
  if (phase !== "offline" && phase !== "error" && phase !== "locked") return null;
  return (
    <div {...stylex.props(s.note)}>
      <span role="status" {...stylex.props(s.loose)}>
        Notes · {message || "Sync paused"}
      </span>
      {phase !== "locked" && (
        <Button xstyle={ui.accent} onClick={() => void sync.now().catch(c.w.error)}>
          Retry
        </Button>
      )}
      <Button onClick={() => c.run("view.sync")}>Settings</Button>
    </div>
  );
}
function Footer({ c, state }: { c: Controller; state: State }) {
  const { hint, transfer } = state;
  return (
    <>
      {!hint && !transfer && !state.journal && !state.guide && !state.layer && !state.drawer && (
        <div {...stylex.props(s.status, state.mobile && s.phoneStatus)}>
          <SyncFailure c={c} />
        </div>
      )}
      {!!(hint || transfer) && (
        <div {...stylex.props(s.status, state.mobile && s.phoneStatus)} aria-live="polite">
          <div {...stylex.props(s.note)}>
            {transfer ? (
              <>
                <span>
                  {transfer.kind === "import" ? "Importing " : "Exporting "}
                  {transfer.done.toLocaleString()}
                  {transfer.total ? " / " + transfer.total.toLocaleString() : ""}
                </span>
                <Button onClick={c.cancel}>Cancel</Button>
              </>
            ) : hint ? (
              <>
                <span {...stylex.props(s.loose, hint.alert && ui.danger)}>{hint.body}</span>
                {hint.action && (
                  <Button
                    xstyle={ui.accent}
                    onClick={() => {
                      c.w.dismiss();
                      hint.onClick?.();
                    }}
                  >
                    {hint.action}
                  </Button>
                )}
                <Icon icon={X} label="Dismiss" size={14} onClick={c.w.dismiss} />
              </>
            ) : null}
          </div>
        </div>
      )}
      {state.leader && (
        <div {...stylex.props(s.leader)} aria-label="Leader keys">
          {[
            ["|", "Split right"],
            ["-", "Split below"],
            ["f", "Quick open"],
            ["s", "Search"],
            ["b", "Tabs"],
            ["e", "Files"],
            ["x", "Close tab"],
            ["w", "Save"],
            ["z", "Focus"],
            ["k", "Commands"],
          ].map(([key, name]) => (
            <span key={key} {...stylex.props(ui.row, s.gap)}>
              <Keys chord={key} caps />
              {name}
            </span>
          ))}
        </div>
      )}
    </>
  );
}
const FilePanel = memo(Sidebar);
const NotePanel = memo(Inspector);

// Size the rails and editor in a single pass. Measuring the middle column
// after changing a rail width made every pointer move lay out the page twice.
function Panels({
  c,
  state,
  nativeSheet,
  children,
}: {
  c: Controller;
  state: State;
  nativeSheet: boolean;
  children: ReactNode;
}) {
  const { sidebar, mobile, drawer, zen } = state;
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const parked = !!state.journal || !!state.guide;
  const enabled = usePluginEnabled("guides");
  useLayoutEffect(() => {
    if (!enabled && state.guide) c.w.update({ guide: undefined });
  }, [enabled, state.guide, c]);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: state.width, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const update = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, []);
  type Rail = "width" | "wide";
  const [drag, preview] = useState<{ key: Rail; size: number }>();
  const dock = !nativeSheet && destination(state);
  const visible = {
    width:
      !mobile && (!dock || state.width >= 1024) && (!!state.vaultSearch || (sidebar.open && !zen)),
    wide: !dock && sidebar.right && !mobile && state.width >= 960 && !zen,
  };
  if (drag && !visible[drag.key]) preview(undefined);
  const width = Math.max(1, size.w);
  const limit = (key: Rail) => Math.min(465, Math.floor(width * (key === "width" ? 0.34 : 0.3)));
  const saved = (key: Rail) => Math.min(sidebar[key], limit(key));
  const extent = (key: Rail) =>
    !visible[key] ? 0 : drag?.key === key ? Math.min(drag.size, limit(key)) : saved(key);
  const leftWidth = extent("width"),
    rightWidth = extent("wide");
  function rule(key: Rail) {
    const left = key === "width";
    const at = left ? leftWidth : width - rightWidth;
    return (
      <Divider
        label={left ? "Resize sidebar" : "Resize details"}
        x
        id={left ? "left" : "right"}
        style={left ? { right: -10, height: "100%", top: 0 } : { left: 0, height: "100%", top: 0 }}
        start={at}
        value={(100 * at) / width}
        onReset={() => c.w.sidebar({ [key]: defaultRail[key] })}
        onChange={(v, pixels, released) => {
          const x = pixels ? v : (width * v) / 100;
          const next = Math.min(limit(key), Math.max(left ? 190 : 210, left ? x : width - x));
          if (pixels && !released) {
            if (next !== extent(key)) preview({ key, size: next });
            return;
          }
          preview(undefined);
          if (next !== saved(key)) c.w.sidebar({ [key]: next });
        }}
        onFinish={() => preview(undefined)}
      />
    );
  }
  return (
    <div
      ref={ref}
      {...stylex.props(s.panels)}
      inert={!!drawer || (mobile && dock)}
      aria-hidden={!!drawer || (mobile && dock)}
    >
      {visible.width && (
        <div {...stylex.props(s.rail)} style={{ width: leftWidth }}>
          {state.guide ? (
            <div ref={setRail} style={{ height: "100%" }} />
          ) : (
            <FilePanel c={c} state={state} />
          )}
          {rule("width")}
        </div>
      )}
      <div {...stylex.props(s.content)}>
        <div {...stylex.props(s.panels, parked && s.parked)} inert={parked} aria-hidden={parked}>
          <Panes
            c={c}
            state={state}
            size={{ w: Math.max(0, size.w - leftWidth - rightWidth), h: size.h }}
            resizing={!!drag}
          />
          {visible.wide && (
            <div {...stylex.props(s.rail)} style={{ width: rightWidth }}>
              {rule("wide")}
              <NotePanel c={c} state={state} />
            </div>
          )}
        </div>
        {state.guide && enabled && (
          <Suspense fallback={null}>
            <Guides c={c} state={state} guide={state.guide} rail={rail} />
          </Suspense>
        )}
        {children}
      </div>
    </div>
  );
}
export function App({ c }: { c: Controller }) {
  const { w } = c,
    state = useSyncExternalStore(w.subscribe, w.snapshot);
  const { settings, mobile, zen } = state;
  const [files, setFiles] = useState(appleSidebar);
  const [palette, setPalette] = useState(applePalette);
  const [dropping, drop] = useState(false);
  const journal = useJournal(c, !!state.journal);
  const system = useDark(),
    viewport = useViewport(),
    host = useHostKeyboard(),
    keyboard = viewport || !!(mobile && state.journal && host);
  const dark = settings.theme === "system" ? system : settings.theme === "dark";
  const title = w.current?.path;
  const native = mobile && state.layer?.type === "palette" ? palette : undefined;
  const material = mobile && android;
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        "content",
        dark ? (mobile ? "#000000" : "#1b1c1d") : material ? "#f9faf5" : "#fdfdfc",
      );
  }, [dark, material, mobile]);
  useLayoutEffect(() => {
    document.title = state.guide
      ? state.guide.root + " — Damai"
      : state.journal
        ? "Journal — Damai"
        : title
          ? displayName(title) + " — Damai"
          : "Damai";
  }, [title, state.journal, state.guide]);
  useLayoutEffect(() => c.mount(), [c]);
  useLayoutEffect(() => syncNativeBindings(settings.keymap), [settings.keymap]);
  const css = {
    "--heading-font": settings.font === "serif" ? "var(--serif)" : "var(--sans)",
    "--heading-track": settings.font === "serif" ? "-.012em" : "-.026em",
    "--title-track": settings.font === "serif" ? "-.024em" : "-.033em",
    "--body": "var(--" + settings.font + ")",
    "--font-size": settings.fontSize + "px",
    "--measure": settings.measure + "ch",
    "--leading": settings.lineHeight,
    "--tracking":
      settings.font === "sans" ? (mobile ? (material ? ".003em" : "-.01em") : "-.012em") : "normal",
    ...(mobile
      ? {
          "--chrome-top": material ? "64px" : "var(--native-top,58px)",
          "--chrome-bottom": material ? "88px" : "var(--native-bottom,66px)",
          "--gutter": material ? "20px" : "22px",
          "--editor-top": zen ? "26px" : "calc(var(--chrome-top) + 6px)",
          "--editor-end": zen
            ? "70px"
            : "calc(var(--chrome-bottom) + env(safe-area-inset-bottom) + 34px)",
        }
      : {}),
  } as CSSProperties;
  return (
    <div
      {...stylex.props(
        bridge.base,
        material ? (dark ? tonalNight : tonal) : dark && night,
        mobile && phoneType,
        s.window,
      )}
      data-platform={material ? "android" : mobile ? "ios" : "desktop"}
      style={css}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        if (state.journal || state.guide) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        drop(!(e.target as Element).closest(".cm-content"));
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) drop(false);
      }}
      onDragEnd={() => drop(false)}
      onDropCapture={() => drop(false)}
      onDrop={(e) => {
        if (state.journal || state.guide) {
          e.preventDefault();
          return;
        }
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void c.receive(e.dataTransfer.files).catch(w.error);
        }
      }}
    >
      <Panels c={c} state={state} nativeSheet={!!native}>
        {journal && <journal.default c={c} state={state} keyboard={keyboard} />}
      </Panels>
      <Phone
        nativeSidebar={!!files}
        nativeSheet={!!native}
        c={c}
        state={state}
        keyboard={keyboard}
        dark={dark}
      />
      {mobile && files && !state.journal && (
        <NativeSidebar
          c={c}
          state={state}
          dark={dark}
          channel={files}
          fallback={() => setFiles(undefined)}
        />
      )}
      <Drawer c={c} state={state} nativeSidebar={!!files} />
      <input
        hidden
        type="file"
        multiple
        id="pick-files"
        onChange={(e) => {
          if (e.target.files?.length) void c.receivePicker([...e.target.files]).catch(w.error);
          e.target.value = "";
        }}
      />
      <input
        hidden
        type="file"
        multiple
        id="pick-folder"
        {...{ webkitdirectory: "" }}
        onChange={(e) => {
          if (e.target.files?.length) void c.receivePicker([...e.target.files]).catch(w.error);
          e.target.value = "";
        }}
      />
      {dropping && (
        <div {...stylex.props(s.drop)}>
          <span {...stylex.props(s.note)}>Add files to {w.profile.name}</span>
        </div>
      )}
      <Footer c={c} state={state} />
      <Layers c={c} state={state} native={native} fallback={() => setPalette(undefined)} />
      <Lightbox
        photo={state.layer?.type === "image" ? state.layer : undefined}
        dismiss={c.dismiss}
      />
    </div>
  );
}
