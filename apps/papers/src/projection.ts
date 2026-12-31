import { z } from "zod/mini";
import { blobId } from "./model";

const line = z.string().check(z.maxLength(1000));
export const metadataSchema = z.object({
  title: line,
  shortTitle: z.string().check(z.maxLength(72)),
  authors: z.array(line).check(z.maxLength(100)),
  year: line,
  doi: line,
  venue: line,
});
export type Metadata = z.infer<typeof metadataSchema>;
const manifest = z.object({
  source: blobId,
  pages: z.int().check(z.positive()),
  // Reserve the exact figure space before the local PDF worker loads.
  localTextPages: z.optional(z.array(z.int().check(z.positive()))),
  pageAspect: z.optional(z.array(z.number().check(z.gte(0.01), z.lte(100)))),
  model: z.enum(["gemini-helium-low", "manual"]),
  metadata: z.optional(metadataSchema),
});
export type Projection = z.infer<typeof manifest>;
const prefix = "<!-- papers-v1 ";
export function preamble(projection: Projection) {
  const value = JSON.stringify(manifest.parse(projection))
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("--", "\\u002d\\u002d");
  return prefix + value + " -->\n";
}
export function readProjection(text: string) {
  if (!text.startsWith(prefix)) return;
  const end = text.indexOf(" -->");
  if (end < 0) throw Error("Incomplete Papers header.");
  return manifest.parse(JSON.parse(text.slice(prefix.length, end)));
}
export function pageSections(text: string, header: Projection) {
  const parts = text.slice(text.indexOf(" -->") + 4).split(/^<!-- page (\d+) -->\s*$/gm);
  if (parts[0].trim() || parts.length !== header.pages * 2 + 1)
    throw Error("The article is missing pages. Check the Markdown against the PDF.");
  return Array.from({ length: header.pages }, (_, i) => {
    const body = parts[2 * i + 2].trim();
    if (Number(parts[2 * i + 1]) !== i + 1 || !body)
      throw Error("The article has empty or out-of-order pages.");
    checkFigures(body, i + 1);
    return body;
  });
}

// The printed sheet is the coordinate system, including its visible crop and
// rotation. Only the verified parent PDF can supply pixels. No file or URL
// from a diagram's alt text or locator is ever followed.
export function figureBox(value: string) {
  const match = /^papers-figure:(\d{1,4}),(\d{1,4}),(\d{1,4}),(\d{1,4})$/.exec(value);
  if (!match) return;
  const [top, left, bottom, right] = match.slice(1).map(Number);
  if (top >= bottom || left >= right || bottom > 1000 || right > 1000) return;
  return {
    x: left / 1000,
    y: top / 1000,
    width: (right - left) / 1000,
    height: (bottom - top) / 1000,
  };
}

export function checkFigures(body: string, page: number) {
  for (const line of body.split("\n")) {
    if (!line.includes("](papers-figure:")) continue;
    const tag = /^!\[[^\]\n]{1,160}\]\((papers-figure:[^)]+)\)$/.exec(line.trim());
    if (!tag || !figureBox(tag[1]))
      throw Error(
        "Check the figure coordinates on page " +
          page +
          ". Expected top, left, bottom, right from 0 to 1000.",
      );
  }
}
