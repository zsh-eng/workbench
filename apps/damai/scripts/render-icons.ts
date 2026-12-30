// Regenerate the web icons from the same four foreground shapes used by
// Xcode. Run bun apps/damai/scripts/render-icons.ts with librsvg installed.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const source = resolve(root, "native/apple/AppIcon.icon/Assets");
const output = resolve(root, "public");

function layer(name: "Sun" | "Leaf" | "Ridge" | "Fold", opacity = 1) {
  const svg = readFileSync(resolve(source, name + ".svg"), "utf8");
  const path = /<path [^>]+\/>/.exec(svg)?.[0];
  if (!path) throw Error("Missing " + name + " path.");
  return " " + path.replace("<path ", '<path opacity="' + opacity + '" ');
}
function icon(round: boolean, safe = false) {
  const box = safe ? "-46 -46 604 604" : "0 0 512 512";
  const shape = safe ? "-46" : "0";
  const width = safe ? "604" : "512";
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + box + '">',
    ' <rect width="' +
      width +
      '" height="' +
      width +
      '" x="' +
      shape +
      '" y="' +
      shape +
      '" rx="' +
      (round ? 116 : 0) +
      '" fill="#f3f1e9"/>',
    layer("Fold"),
    layer("Ridge"),
    layer("Leaf", 0.94),
    layer("Sun"),
    "</svg>\n",
  ].join("\n");
}
writeFileSync(resolve(output, "icon.svg"), icon(true));
for (const size of [180, 192, 512, "maskable"] as const) {
  const px = String(size === "maskable" ? 512 : size);
  execFileSync(
    "rsvg-convert",
    ["-w", px, "-h", px, "-o", resolve(output, "icon-" + size + ".png")],
    { input: icon(size === 192 || size === 512, size === "maskable") },
  );
}
