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
