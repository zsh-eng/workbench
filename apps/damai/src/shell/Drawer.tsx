import { useLayoutEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { t } from "../design/tokens.stylex";
import { android } from "../design/platform";
import { pull, slide } from "../design/panelMotion";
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
});

export function Drawer({ c, state }: { c: Controller; state: State }) {
  const { drawer } = state;
  const [last, keep] = useState<State["drawer"]>(drawer);
  if (drawer && drawer !== last) keep(drawer);
  const side = drawer ?? last;
  const panel = useRef<HTMLDivElement>(null),
    shade = useRef<HTMLButtonElement>(null);
  const close = () => c.w.update({ drawer: undefined });
  useLayoutEffect(() => {
    if (!panel.current || !side) return;
    if (drawer) {
      panel.current.focus({ preventScroll: true });
    }
    slide({ panel: panel.current, edge: side, shade: shade.current }, !!drawer, () => {
      if (!drawer) keep(undefined);
    });
  }, [side, drawer]);
  if (!side) return null;
  return (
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
        onPointerDown={(e) =>
          pull(e, { panel: e.currentTarget, edge: side, shade: shade.current }, close)
        }
      >
        {side === "left" ? <Sidebar c={c} state={state} /> : <Inspector c={c} state={state} />}
      </div>
    </>
  );
}
