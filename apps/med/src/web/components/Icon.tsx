import type { CSSProperties, ReactNode, SVGProps } from "react";
import { pierreIcons } from "./pierre-icons";

// Med's icons are Pierre's, the set that Diffs and Trees draw with (see
// upstream/PIERRE-ICONS.md): filled shapes on a 16-pixel grid, with lines
// 1.5 pixels wide and a lighter second tone. scripts/pierre-icons.ts copies
// them. Where Pierre has no icon, Med draws one below, on the same grid at
// the same weight. Take a new icon from Pierre's set, and name it for what
// it does in Med.
type PierreName = keyof typeof pierreIcons;
type DrawnName =
  | "link"
  | "brief"
  | "claude"
  | "codex"
  | "command"
  | "pullRequest"
  | "repository"
  | "testFile"
  | "restore"
  | "focusExit"
  | "fork"
  | "play"
  | "pause"
  | "turn"
  | "quote"
  | "usage"
  | "bell"
  | "dashboard";
export type IconName = PierreName | DrawnName;

/** Strokes on the 16-pixel grid, as wide as Pierre's lines. */
const drawn: Record<DrawnName, ReactNode> = {
  link: (
    <path d="M6.5 5.25 8.75 3a3 3 0 1 1 4.25 4.25L10.75 9.5M5.25 6.5 3 8.75A3 3 0 1 0 7.25 13l2.25-2.25M5.75 10.25l4.5-4.5" />
  ),
  // Indented lines with a change bar beside one of them: Med's own mark.
  brief: <path d="M6 3.75h7.25M8 8h5.25M6 12.25h4.5M2.75 6.75v2.5" />,
  // Claude's spark: eight rays from the centre.
  claude: (
    <path d="M8 2.25v3.5M8 10.25v3.5M2.25 8h3.5M10.25 8h3.5M3.95 3.95l2.45 2.45M9.6 9.6l2.45 2.45M12.05 3.95 9.6 6.4M6.4 9.6l-2.45 2.45" />
  ),
  // Codex works in a terminal: a prompt in a window.
  codex: (
    <>
      <rect x="2.25" y="3" width="11.5" height="10" rx="2.25" />
      <path d="m5 6.5 1.75 1.5L5 9.5M8.25 10h2.75" />
    </>
  ),
  // The Command key: a square with a loop at each corner.
  command: (
    <path d="M6 6h4v4H6zM6 6V4.25A1.75 1.75 0 1 0 4.25 6H6M10 6V4.25a1.75 1.75 0 1 1 1.75 1.75H10M10 10v1.75A1.75 1.75 0 1 0 11.75 10H10M6 10v1.75A1.75 1.75 0 1 1 4.25 10H6" />
  ),
  // A branch that comes back: two ends on the left, and an arrow into the
  // right one.
  pullRequest: (
    <>
      <circle cx="4" cy="3.5" r="1.75" />
      <circle cx="4" cy="12.5" r="1.75" />
      <circle cx="12" cy="12.5" r="1.75" />
      <path d="M4 5.25v5.5M12 10.75v-4.5a1.75 1.75 0 0 0-1.75-1.75H7.5M9.25 2.75 7.5 4.5l1.75 1.75" />
    </>
  ),
  // A book with its spine at the left: a repository.
  repository: <path d="M3.75 12.25v-8a1.5 1.5 0 0 1 1.5-1.5h7v8h-7a1.5 1.5 0 0 0 0 3h7" />,
  // A flask.
  testFile: (
    <path d="M5.75 1.75h4.5M6.75 1.75v4.5L3.2 12.4a1.25 1.25 0 0 0 1.08 1.85h7.44a1.25 1.25 0 0 0 1.08-1.85L9.25 6.25v-4.5M4.6 10h6.8" />
  ),
  // Pierre's ArrowsExpand, turned inward.
  restore: <path d="M9.75 1.75v4.5h4.5M10.25 5.75l4-4M6.25 14.25v-4.5h-4.5M5.75 10.25l-4 4" />,
  focusExit: <path d="M9.75 1.75v4.5h4.5M10.25 5.75l4-4M6.25 14.25v-4.5h-4.5M5.75 10.25l-4 4" />,
  // A path that splits in two, each way an arrow: a session forked from a
  // reply goes on in a thread of its own. Pierre's Branch is Git's.
  fork: (
    <path d="M1.75 8h3.5c1.6 0 2.4-.9 3.4-2.1l2.6-3.15M5.25 8c1.6 0 2.4.9 3.4 2.1l2.6 3.15M8.5 2.25h3.25V5.5M8.5 13.75h3.25V10.5" />
  ),
  play: <path d="M4.75 3.25v9.5L12.5 8z" />,
  pause: <path d="M5.5 3.25v9.5M10.5 3.25v9.5" />,
  // Arrows to the right and down from one corner: a diagram's two ways.
  turn: <path d="M3.75 3.75h9M11 1.75l2 2-2 2M3.75 3.75v9M1.75 11l2 2 2-2" />,
  // Curved reply arrow pointing back-left to a cited passage.
  quote: <path d="M6.25 4.25 2.75 7.75l3.5 3.5M3.25 7.75h6.25a3.75 3.75 0 0 1 3.75 3.75v1" />,
  // Three columns from one baseline: the Usage page's spend by day.
  usage: <path d="M2.25 13.75h11.5M4.75 11v-2.5M8 11V4.75M11.25 11V7.25" />,
  // A quiet notification bell on the 16-pixel grid.
  bell: (
    <path d="M12.25 9.75V6.5a4.25 4.25 0 1 0-8.5 0v3.25l-1.25 1.75h11zM6.5 13.25a1.6 1.6 0 0 0 3 0" />
  ),
  // A four-panel bento grid on the 16-pixel grid: distinct from the Display sliders icon.
  dashboard: (
    <>
      <rect x="2.25" y="2.25" width="4.75" height="6.25" rx="1.25" />
      <rect x="9" y="2.25" width="4.75" height="3.75" rx="1.25" />
      <rect x="2.25" y="10.5" width="4.75" height="3.25" rx="1.25" />
      <rect x="9" y="8" width="4.75" height="5.75" rx="1.25" />
    </>
  ),
};

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** A Pierre icon's shapes, turned when its name faces another way. */
function pierreShapes(name: PierreName) {
  const icon = pierreIcons[name] as (typeof pierreIcons)[PierreName] & { turn?: number };
  const [, , width, height] = icon.box.split(" ").map(Number);
  const transform = icon.turn ? `rotate(${icon.turn} ${width! / 2} ${height! / 2})` : undefined;
  return { icon, transform };
}

/** An icon's shapes, without its <svg>, for a control that draws over it
 * itself, such as Copy comments turning into a check. Pierre's grid. */
export function IconShapes({ name }: { name: PierreName }) {
  const { icon, transform } = pierreShapes(name);
  return (
    <g transform={transform}>
      {icon.shapes.map(([tag, attributes], index) => {
        const Tag = tag as "path";
        return <Tag key={index} {...(attributes as SVGProps<SVGPathElement>)} />;
      })}
    </g>
  );
}

/** Every icon name, for the elements page. */
export const iconNames = [...Object.keys(pierreIcons), ...Object.keys(drawn)] as IconName[];

export function Icon({
  name,
  size = 16,
  style,
  className,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
  /** With `style`, what `stylex.props` returns. */
  className?: string;
}) {
  const box = {
    width: size,
    height: size,
    "aria-hidden": true,
    focusable: false,
    className,
    style: { flexShrink: 0, ...style },
  } as const;
  if (name in drawn)
    return (
      <svg
        {...box}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {drawn[name as DrawnName]}
      </svg>
    );
  return (
    <svg {...box} viewBox={pierreIcons[name as PierreName].box} fill="currentColor">
      <IconShapes name={name as PierreName} />
    </svg>
  );
}

/** A Pierre icon as markup, for buttons that the page builds outside React. */
export function iconMarkup(name: PierreName, size = 16) {
  const { icon, transform } = pierreShapes(name);
  const shapes = icon.shapes
    .map(
      ([tag, attributes]) =>
        `<${tag} ${Object.entries(attributes)
          .map(([key, value]) => `${kebab(key)}="${value}"`)
          .join(" ")}/>`,
    )
    .join("");
  return `<svg width="${size}" height="${size}" viewBox="${icon.box}" fill="currentColor" aria-hidden="true" focusable="false"><g${transform ? ` transform="${transform}"` : ""}>${shapes}</g></svg>`;
}
