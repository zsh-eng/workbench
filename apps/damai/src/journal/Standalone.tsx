import { useState, useEffect } from "react";
import * as stylex from "@stylexjs/stylex";
import { bridge, night, t, d, phoneType } from "../design/tokens.stylex";
import { defaults } from "../vault/settings";
import Journal from "./Journal";

const s = stylex.create({
  base: {
    position: "absolute",
    top: "env(safe-area-inset-top)",
    left: "env(safe-area-inset-left)",
    right: "env(safe-area-inset-right)",
    bottom: 0,
    backgroundColor: t.canvas,
    color: t.ink,
    "--measure": "61ch",
    "--leading": "1.5",
    "--body": "var(--sans)",
    "--gutter": "22px",
    "--font-size": "15px",
  },
  issue: {
    position: "absolute",
    top: "calc(env(safe-area-inset-top) + 52px)",
    left: "50%",
    transform: "translateX(-50%)",
    padding: "8px 14px",
    maxWidth: "88%",
    fontSize: d.small,
    borderRadius: d.l,
    color: t.ink,
    backgroundColor: t.pop,
    boxShadow: t.miniShadow,
    zIndex: 10,
  },
});

function useMatches(condition: string) {
  const [query] = useState(() => matchMedia(condition));
  const [matches, update] = useState(query.matches);
  useEffect(() => {
    const refresh = () => update(query.matches);
    query.addEventListener("change", refresh);
    return () => query.removeEventListener("change", refresh);
  }, [query]);
  return matches;
}

// A broken or blocked Notes database must not lock the private journal.
// Use the same Journal database and its existing local drafts.
export default function Standalone() {
  const [issue, show] = useState("");
  const mobile = useMatches("(max-width: 760px)");
  const dark = useMatches("(prefers-color-scheme: dark)");
  return (
    <div {...stylex.props(bridge.base, s.base, mobile && phoneType, dark && night)}>
      <Journal
        keyboard={false}
        state={{ journal: true, sidebar: { open: false }, settings: defaults, mobile }}
        retryNotes={() => location.reload()}
        fault={show}
      />
      {issue && (
        <div role="alert" {...stylex.props(s.issue)}>
          <button onClick={() => show("")}>{issue}</button>
        </div>
      )}
    </div>
  );
}
