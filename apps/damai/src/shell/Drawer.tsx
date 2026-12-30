import { useLayoutEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { t } from "../design/tokens.stylex";
import { android } from "../design/platform";
import { flushSync } from "react-dom";
import { Magnifier } from "@workbench/workspace-icons";
import { noteGestures } from "../design/noteGestures";
import { pull, slide, place } from "../design/panelMotion";
import { Sidebar } from "./Sidebar";
import { Inspector } from "./Inspector";
import type { State } from "./workspace";
import type { Controller } from "./controller";

const s = stylex.create({
  shade: { position: "absolute", inset: 0, zIndex: 14, backgroundColor: t.darken, borderRadius: 0 },
  drawer: {
    position: "absolute",
    zIndex: 15,
    top: 0,
    bottom: 0,
    width: "min(90vw,364px)",
    backgroundColor: t.panel,
    boxShadow: t.shadow,
    overflow: "hidden",
    outlineStyle: "none",
    paddingTop: "env(safe-area-inset-top)",
    paddingBottom: "env(safe-area-inset-bottom)",
    touchAction: "pan-y",
  },
  material: { width: "min(calc(100vw - 48px),360px)" },
  left: {
    left: 0,
    borderTopRightRadius: 24,
    borderBottomRightRadius: 24,
    paddingLeft: "env(safe-area-inset-left)",
  },
  right: {
    right: 0,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
    paddingRight: "env(safe-area-inset-right)",
  },
  inactive: { pointerEvents: "none" },
  cue: {
    position: "absolute",
    pointerEvents: "none",
    display: "grid",
    placeItems: "center",
    top: "calc(env(safe-area-inset-top) + var(--native-top, 44px) + 12px)",
    left: "calc(50% - 19px)",
    width: 38,
    height: 38,
    zIndex: 12,
    borderRadius: "50%",
    opacity: 0,
    backgroundColor: t.pop,
    boxShadow: t.miniShadow,
    color: { default: t.muted, ":is([data-armed])": t.accent },
  },
  ring: { position: "absolute", inset: 0, width: 38, height: 38, transform: "rotate(-90deg)" },
});

export function Drawer({ c, state }: { c: Controller; state: State }) {
  const { drawer } = state;
  const [last, keep] = useState<State["drawer"]>(drawer);
  // An exit can retain the panel only while the mobile surface is mounted.
  const side = state.mobile ? (drawer ?? last) : undefined;
  if (side !== last) keep(side);
  const panel = useRef<HTMLDivElement>(null),
    shade = useRef<HTMLButtonElement>(null);
  const direct = useRef<(() => void) | undefined>(undefined),
    cancelPull = useRef<ReturnType<typeof pull>>(undefined),
    cue = useRef<HTMLDivElement>(null);
  const close = () => c.w.update({ drawer: undefined });
  useLayoutEffect(() => {
    if (!state.mobile || !cue.current) return;
    return noteGestures({
      cue: cue.current,
      eligible: (el) => {
        const now = c.w.state;
        return (
          now.mobile &&
          !now.drawer &&
          !now.layer &&
          !now.zen &&
          c.view?.scrollDOM === el &&
          !c.view.composing &&
          !el.closest("[data-pane]")?.querySelector('[role="search"]')
        );
      },
      reveal: (edge, cancel) => {
        direct.current = cancel;
        flushSync(() => c.w.update({ drawer: edge }));
        if (!panel.current) {
          direct.current = undefined;
          return null;
        }
        const surface = { panel: panel.current, edge, shade: shade.current };
        place(surface, 1);
        return surface;
      },
      settle: (surface, open) => {
        direct.current = undefined;
        if (panel.current !== surface.panel || c.w.state.drawer !== surface.edge) return;
        if (!open) {
          c.w.update({ drawer: undefined });
          return;
        }
        surface.panel.focus({ preventScroll: true });
        slide(surface, true);
      },
      search: () => flushSync(() => c.run("view.quickOpen")),
    });
  }, [state.mobile, c]);
  useLayoutEffect(() => {
    if (!drawer) return;
    // Back or Escape can dismiss mid-swipe. Retire both gesture owners
    // before a late move or release can interrupt the exit animation.
    return () => {
      direct.current?.();
      cancelPull.current?.();
      cancelPull.current = undefined;
    };
  }, [drawer]);
  useLayoutEffect(() => {
    if (!panel.current || !side || direct.current) return;
    if (drawer) {
      panel.current.focus({ preventScroll: true });
    }
    slide({ panel: panel.current, edge: side, shade: shade.current }, !!drawer, () => {
      if (!drawer) keep(undefined);
    });
  }, [side, drawer]);
  if (!state.mobile) return null;
  return (
    <>
      <div data-search-pull="" aria-hidden ref={cue} {...stylex.props(s.cue)}>
        <Magnifier size={18} />
        <svg {...stylex.props(s.ring)} viewBox="0 0 38 38" fill="none">
          <circle
            cx={19}
            cy={19}
            r={17.5}
            pathLength={100}
            strokeDasharray={100}
            strokeLinecap="round"
            strokeWidth={1.6}
            stroke="currentColor"
          />
        </svg>
      </div>
      {side && (
        <>
          <button
            aria-label="Close drawer"
            ref={shade}
            tabIndex={-1}
            inert={!drawer}
            aria-hidden={!drawer}
            {...stylex.props(s.shade, !drawer && s.inactive)}
            onClick={close}
          />
          <div
            key={side}
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={side === "left" ? "Files" : "Note details"}
            inert={!drawer}
            aria-hidden={!drawer}
            tabIndex={-1}
            {...stylex.props(
              s.drawer,
              android && s.material,
              side === "left" ? s.left : s.right,
              !drawer && s.inactive,
            )}
            onPointerDown={(e) => {
              const cancel = pull(
                e,
                { panel: e.currentTarget, edge: side, shade: shade.current },
                close,
              );
              if (cancel) cancelPull.current = cancel;
            }}
          >
            {side === "left" ? <Sidebar c={c} state={state} /> : <Inspector c={c} state={state} />}
          </div>
        </>
      )}
    </>
  );
}
