import * as stylex from "@stylexjs/stylex";
import { NotebookText, MessageCircle } from "lucide-react";
import type { Controller } from "../shell/controller";
import { d, t } from "../design/tokens.stylex";
import { android } from "../design/platform";

const s = stylex.create({
  strip: {
    position: "relative",
    display: "flex",
    isolation: "isolate",
    flexShrink: 0,
    alignItems: "center",
    margin: 12,
    backgroundColor: t.well,
    borderRadius: d.l,
    padding: 3,
    boxShadow: "inset 0 0 0 .5px var(--line)",
  },
  compact: {
    margin: 0,
    padding: 3,
    borderRadius: 99,
    backgroundColor: "transparent",
    boxShadow: "none",
  },
  indicator: {
    position: "absolute",
    insetBlock: 3,
    left: 3,
    width: "calc(50% - 3px)",
    borderRadius: d.m,
    backgroundColor: t.pop,
    boxShadow: t.miniShadow,
    zIndex: -1,
    transition: "transform 205ms cubic-bezier(.2,.8,.22,1)",
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  },
  pill: { backgroundColor: t.chosen, boxShadow: "none", borderRadius: 99 },
  material: { backgroundColor: t.accentSoft },
  moved: { transform: "translateX(100%)" },
  choice: {
    flex: "1 1 50%",
    display: "flex",
    gap: 7,
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    fontWeight: 510,
    fontSize: d.small,
    height: 31,
    letterSpacing: "-.006em",
    borderRadius: d.m,
    color: { default: t.muted, ":hover": t.ink },
  },
  pressed: { color: t.ink },
  target: {
    "@media(max-width:365px)": { minWidth: 46 },
    minWidth: 53,
    height: 42,
    borderRadius: 99,
  },
});
export function Destinations({
  c,
  journal = false,
  phone = false,
}: {
  c: Controller;
  journal?: boolean;
  phone?: boolean;
}) {
  return (
    <div role="group" aria-label="Workspaces" {...stylex.props(s.strip, phone && s.compact)}>
      <span
        aria-hidden
        {...stylex.props(
          s.indicator,
          phone && s.pill,
          phone && android && s.material,
          journal && s.moved,
        )}
      />
      {(["Notes", "Journal"] as const).map((name, i) => {
        const active = i === Number(journal),
          Symbol = i ? MessageCircle : NotebookText;
        return (
          <button
            key={name}
            aria-pressed={active}
            aria-label={name}
            title={name}
            {...stylex.props(s.choice, phone && s.target, active && s.pressed)}
            onClick={() => {
              if (active && journal) window.dispatchEvent(new Event("damai:journal-latest"));
              else if (active && phone) c.run("view.tabs");
              else if (!active) c.run("view.journal");
            }}
          >
            <Symbol
              aria-hidden
              size={phone ? 21 : 15}
              strokeWidth={phone ? (active ? 2 : 1.65) : 1.7}
              fill={active && i === 1 && phone ? "currentColor" : "none"}
            />
            {!phone && name}
          </button>
        );
      })}
    </div>
  );
}
