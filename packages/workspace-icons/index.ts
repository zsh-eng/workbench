import { createLucideIcon } from "lucide-react";

// Draw for a 16px optical box. Lucide's 24-unit viewBox makes 1.5 units
// one pixel. Keep straight segments on that grid, circles just outside.
const frame =
  "M6 3h12a3.75 3.75 0 0 1 3.75 3.75v10.5A3.75 3.75 0 0 1 18 21H6a3.75 3.75 0 0 1-3.75-3.75V6.75A3.75 3.75 0 0 1 6 3Z";

export const SidebarLeft = createLucideIcon("SidebarLeft", [
  ["path", { d: frame + " M9 3.75v16.5", key: "outline" }],
  [
    "path",
    {
      d: "M3 6.75a3 3 0 0 1 3-3h3v16.5H6a3 3 0 0 1-3-3z",
      fill: "currentColor",
      fillOpacity: ".15",
      stroke: "none",
      key: "paper",
    },
  ],
]);
export const SidebarRight = createLucideIcon("SidebarRight", [
  ["path", { d: frame + " M15 3.75v16.5", key: "outline" }],
  [
    "path",
    {
      d: "M21 6.75a3 3 0 0 0-3-3h-3v16.5h3a3 3 0 0 0 3-3z",
      fill: "currentColor",
      fillOpacity: ".15",
      stroke: "none",
      key: "paper",
    },
  ],
]);
export const Compose = createLucideIcon("Compose", [
  [
    "path",
    { d: "M12 3.75H6.75a3 3 0 0 0-3 3v10.5a3 3 0 0 0 3 3h10.5a3 3 0 0 0 3-3V12", key: "sheet" },
  ],
  [
    "path",
    {
      d: "m17.45 3.1-8.2 8.2-.86 4.31 4.31-.86 8.2-8.2a2.44 2.44 0 0 0-3.45-3.45ZM16.5 4.05l3.45 3.45",
      key: "nib",
    },
  ],
]);
export const Magnifier = createLucideIcon("Magnifier", [
  ["circle", { cx: "10.5", cy: "10.5", r: "7.45", key: "lens" }],
  ["path", { d: "m16 16 5.25 5.25", strokeWidth: "2.1", key: "handle" }],
]);
export const More = createLucideIcon(
  "More",
  [4.5, 12, 19.5].map((cx) => [
    "circle",
    { cx: String(cx), cy: "12", r: "1.73", stroke: "none", fill: "currentColor", key: String(cx) },
  ]),
);
export const Stack = createLucideIcon("Stack", [
  [
    "path",
    {
      d: "M18.6 7.2v12a1.8 1.8 0 0 1-1.8 1.8H6.15a1.8 1.8 0 0 1-1.8-1.8v-12a1.8 1.8 0 0 1 1.8-1.8H16.8a1.8 1.8 0 0 1 1.8 1.8Z",
      key: "paper",
    },
  ],
  [
    "path",
    { d: "M7.4 2.25h10.4a3.9 3.9 0 0 1 3.9 3.9V17M8.25 10.5h6.5M8.25 14.25h4", key: "line" },
  ],
]);
export const Back = createLucideIcon("Back", [
  ["path", { d: "M20.25 12H4.5m6.75-7.5L3.75 12l7.5 7.5", key: "arrow" }],
]);
export const Grid = createLucideIcon("Grid", [
  ["rect", { x: "3", y: "3", width: "7.5", height: "7.5", rx: "1.6", key: "a" }],
  ["rect", { x: "13.5", y: "3", width: "7.5", height: "7.5", rx: "1.6", key: "b" }],
  ["rect", { x: "3", y: "13.5", width: "7.5", height: "7.5", rx: "1.6", key: "c" }],
  ["rect", { x: "13.5", y: "13.5", width: "7.5", height: "7.5", rx: "1.6", key: "d" }],
]);
export const Rows = createLucideIcon("Rows", [
  ["path", { d: "M8.25 5.25h12.5M8.25 12h12.5M8.25 18.75h12.5", key: "lines" }],
  ["path", { d: "M3 5.25h.75M3 12h.75M3 18.75h.75", strokeWidth: "2.25", key: "marks" }],
]);

// The objects in the library share the 16 px sidebar grid. Curves extend
// a fraction beyond the square frame so the clock and star read at equal size.
export const Books = createLucideIcon("Books", [
  ["rect", { x: "2.25", y: "3.75", width: "4.5", height: "16.5", rx: "1.25", key: "book" }],
  [
    "path",
    {
      d: "M10.5 3.75v16.5m3.45-15.3 3.1-.85a.85.85 0 0 1 1.05.6l3.75 13.6a.84.84 0 0 1-.59 1.04l-3.1.85a.86.86 0 0 1-1.06-.6L13.36 6a.86.86 0 0 1 .59-1.05Zm.7 5.65 4.65-1.28",
      key: "spines",
    },
  ],
]);
export const Recent = createLucideIcon("Recent", [
  ["path", { d: "M3.75 8.4a9.25 9.25 0 1 1-.45 6.9M3 3.8v5.3h5.3", key: "circle" }],
  ["path", { d: "M12 6.75v5.5l3.7 2.15", key: "clock" }],
]);
export const BookmarkStar = createLucideIcon("BookmarkStar", [
  [
    "path",
    {
      d: "M11.1 3.23a1 1 0 0 1 1.8 0l2.45 5.04 5.55.82a1 1 0 0 1 .55 1.71l-4.01 3.9.94 5.5a1 1 0 0 1-1.45 1.08L12 18.64l-4.93 2.64a1 1 0 0 1-1.45-1.08l.94-5.5-4.01-3.9a1 1 0 0 1 .55-1.71l5.55-.82Z",
      key: "star",
    },
  ],
]);
export const Annotate = createLucideIcon("Annotate", [
  [
    "path",
    {
      d: "m8.9 14.3.35 3-3.95 3.95-3.05-3.05L6.2 14l.2-1.8a2 2 0 0 1 .58-1.23l8-8a1.75 1.75 0 0 1 2.47 0l3.55 3.55a1.75 1.75 0 0 1 0 2.47L13 17a2 2 0 0 1-1.22.58l-2.53.26M9 9l6 6M12 21h9",
      key: "mark",
    },
  ],
]);
export const ArchiveBox = createLucideIcon("ArchiveBox", [
  ["rect", { x: "2.25", y: "3.75", width: "19.5", height: "4.5", rx: "1.4", key: "lid" }],
  [
    "path",
    { d: "M4 8.65v10.1c0 .83.67 1.5 1.5 1.5h13c.83 0 1.5-.67 1.5-1.5V8.65M10 12h4", key: "box" },
  ],
]);
export const Sort = createLucideIcon("Sort", [
  [
    "path",
    {
      d: "M5.25 3.75v16.5m-3.75-4.5 3.75 4.5L9 15.75M10.5 5.25h11.25m-11.25 5.25h8.25M12.75 15.75h3",
      key: "order",
    },
  ],
]);
