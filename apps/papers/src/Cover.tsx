import { memo } from "react";
import { Star } from "lucide-react";
import { sourceName, displayTitle, type Paper } from "./model";

// The paper keeps its colour across folders, devices and metadata edits.
const designs = [
  ["#d3e0ee", "#e6e7ec", "#ffcfad", "#ffab95"],
  ["#193e4b", "#2d6572", "#93aba6", "#ede7ca", 1],
  ["#081834", "#023f6f", "#058699", "#cbffd7", 1],
  ["#f3d9c0", "#efac8a", "#d55e3d", "#eca94c"],
  ["#d0eae3", "#9adcd0", "#27a2a2", "#026679"],
  ["#431e18", "#873c27", "#d77545", "#f5cb81", 1],
  ["#e9e9d7", "#cbdbbb", "#a2c092", "#547e70"],
  ["#f7f2dd", "#e5dfc8", "#ceb890", "#c59968"],
  ["#14302b", "#16574a", "#39a77b", "#eced91", 1],
  ["#ffe0b6", "#ffcf88", "#ed8250", "#d05042"],
  ["#a9ddff", "#79c9f8", "#0088db", "#0c4195"],
  ["#1b2527", "#364443", "#789087", "#ccdcb8", 1],
  ["#e9e6e0", "#cccbc7", "#949ba9", "#4c5870"],
  ["#f6dfd3", "#f3c9ae", "#de8360", "#b85940"],
  ["#302d29", "#654638", "#b37a51", "#f4d2a6", 1],
  ["#043e68", "#0f6395", "#8cc3db", "#f3f5ec", 1],
] as const;
export const coverCount = designs.length;
export function seed(paper: Paper) {
  let h = 2166136261;
  for (const c of paper.id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function finish(p: Paper) {
  const n = seed(p);
  const [a, b, c, d, dark] = designs[(p.cover ?? n) % designs.length];
  const x = 5 + ((n >>> 5) % 91);
  const angle = 161 + ((n >>> 12) % 32);
  const high = 40 + ((n >>> 8) % 16);
  const base =
    "linear-gradient(" +
    angle +
    "deg," +
    a +
    ", " +
    b +
    " " +
    high +
    "%, " +
    c +
    " 88%, " +
    d +
    " 105%)";
  const mist =
    "radial-gradient(110% 57% at " +
    x +
    "% 108%," +
    d +
    " 2%,transparent 78%)," +
    "radial-gradient(105% 68% at " +
    (125 - x) +
    "% 71%," +
    c +
    "7a,transparent 80%)";
  return { backgroundImage: mist + "," + base, color: dark ? "#fff" : "#161819" };
}
export const Cover = memo(function Cover({
  paper,
  small = false,
}: {
  paper: Paper;
  small?: boolean;
}) {
  const title = displayTitle(paper);
  const style = finish(paper);
  const author = paper.authors[0]?.split(/[, ]/).filter(Boolean).at(-1);
  const subject = [author, paper.tags[0], paper.venue, sourceName(paper)].find(
    (s) => s && s.length <= (paper.year ? 14 : 18) && !s.startsWith("_"),
  );
  const kicker = [paper.year, subject].filter(Boolean).join(" · ");
  return (
    <div
      className={"cover" + (small ? " tiny" : "")}
      style={style}
      data-inverse={style.color === "#fff" || undefined}
      aria-hidden="true"
    >
      {!small && (
        <>
          <div
            className={
              "cover-title " + (title.length > 40 ? "long" : title.length > 26 ? "medium" : "")
            }
          >
            {title}
          </div>
          {kicker && <div className="cover-line">{kicker}</div>}
          {paper.starred && <Star className="pinned" fill="currentColor" size={15} />}
        </>
      )}
    </div>
  );
});
