import * as stylex from "@stylexjs/stylex";
import { NotebookText, MessageCircle } from "lucide-react";
import type { Controller } from "../shell/controller";
import { t } from "../design/tokens.stylex";
import { android } from "../design/platform";

const s = stylex.create({
  strip: {
    position: "relative",
    display: "flex",
    isolation: "isolate",
    flexShrink: 0,
    alignItems: "center",
    padding: 3,
    borderRadius: 99,
  },
  indicator: {
    position: "absolute",
    insetBlock: 3,
    left: 3,
    width: "calc(50% - 3px)",
    borderRadius: 99,
    backgroundColor: t.chosen,
    zIndex: -1,
    transition: "transform 205ms cubic-bezier(.2,.8,.22,1)",
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  },
  material: { backgroundColor: t.accentSoft },
  moved: { transform: "translateX(100%)" },
  choice: {
    flex: "1 1 50%",
    display: "flex",
    gap: 7,
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    color: { default: t.muted, ":hover": t.ink },
    "@media(max-width:365px)": { minWidth: 46 },
    minWidth: 53,
    height: 42,
    borderRadius: 99,
  },
  pressed: { color: t.ink },
});
export function PhoneDestinations({ c, journal = false }: { c: Controller; journal?: boolean }) {
  return (
    <div role="group" aria-label="Workspaces" {...stylex.props(s.strip)}>
      <span aria-hidden {...stylex.props(s.indicator, android && s.material, journal && s.moved)} />
      {(["Notes", "Journal"] as const).map((name, i) => {
        const active = i === Number(journal),
          Symbol = i ? MessageCircle : NotebookText;
        return (
          <button
            key={name}
            aria-pressed={active}
            aria-label={name}
            title={name}
            {...stylex.props(s.choice, active && s.pressed)}
            onClick={() => {
              if (active && journal) window.dispatchEvent(new Event("damai:journal-latest"));
              else if (active) c.run("view.tabs");
              else c.run("view.journal");
            }}
          >
            <Symbol
              aria-hidden
              size={21}
              strokeWidth={active ? 2 : 1.65}
              fill={active && i === 1 ? "currentColor" : "none"}
            />
          </button>
        );
      })}
    </div>
  );
}
