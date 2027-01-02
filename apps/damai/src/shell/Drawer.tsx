import { useLayoutEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { t } from "../design/tokens.stylex";
import { android } from "../design/platform";
import { flushSync } from "react-dom";
import { Search } from "lucide-react";
import { Material } from "../design/Material";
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
    top: "calc(env(safe-area-inset-top) + var(--chrome-top))",
    left: "calc(50% - 12px)",
    width: 24,
    height: 24,
    zIndex: 12,
    opacity: 0,
    color: { default: t.muted, ":is([data-armed])": t.ink },
  },
});

export function Drawer({
  c,
  state,
  nativeSidebar,
}: {
  c: Controller;
  state: State;
  nativeSidebar: boolean;
}) {
  const drawer = nativeSidebar && state.drawer === "left" ? undefined : state.drawer;
  const [last, keep] = useState<State["drawer"]>(drawer);
  // At intermediate widths files stay docked, but note details still
  // need a drawer. Never leave an inert workspace without a visible panel.
  const edge = drawer ?? last;
  const side = state.mobile || (state.width < 960 && edge === "right") ? edge : undefined;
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
      nativeSidebar,
      file: () => c.w.current?.id,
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
      search: () =>
        flushSync(() => {
          if (c.mobileSearch?.file === c.w.active)
            c.pick(c.mobileSearch.mode, c.mobileSearch.query);
          else c.run("view.quickOpen");
        }),
    });
  }, [state.mobile, c, nativeSidebar]);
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
    if (!drawer) return c.restoreDrawerFocus();
  }, [c, drawer]);
  useLayoutEffect(() => {
    if (!panel.current || !side || direct.current) return;
    if (drawer) {
      panel.current.focus({ preventScroll: true });
    }
    slide({ panel: panel.current, edge: side, shade: shade.current }, !!drawer, () => {
      if (!drawer) keep(undefined);
    });
  }, [side, drawer]);
  if (!state.mobile && !side) return null;
  return (
    <>
      {state.mobile && (
        <div data-search-pull="" aria-hidden ref={cue} {...stylex.props(s.cue)}>
          {android ? <Material name="search" size={24} /> : <Search size={20} strokeWidth={2.05} />}
        </div>
      )}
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
            aria-modal={state.layer?.type === "actions" ? undefined : true}
            aria-owns={state.layer?.type === "actions" ? "workspace-menu" : undefined}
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
