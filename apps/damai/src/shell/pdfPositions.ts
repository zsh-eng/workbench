import { positions, saveView } from "./viewStorage";
import type { Entry } from "../vault/types";

export const pdfZoomLevels = [100, 125, 150, 200, 300, 400];
export type PdfZoom = number | "width";
type Position = {
  file: string;
  digest: string;
  page: number;
  zoom: PdfZoom;
  x: number;
  y: number;
};
const limit = 80;
function valid(p: Position) {
  return (
    p &&
    typeof p.file === "string" &&
    typeof p.digest === "string" &&
    Number.isSafeInteger(p.page) &&
    p.page > 0 &&
    (p.zoom === "width" || pdfZoomLevels.includes(p.zoom)) &&
    [p.x, p.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
  );
}

// Mirrors the window-local caret cache. Never store file data, parser
// handles or live DOM, and keep storage writes off the scrolling path.
export class PdfPositions {
  private key: string;
  private items = new Map<string, Position>();
  // Scroll events can be queued behind a native command or page hide.
  // Only mounted sheets have a sampler. The saved positions are plain data.
  private mounted = new Map<string, () => void>();
  constructor(vault: string) {
    this.key = "damai.pdf." + vault;
    for (const [key, position] of positions(this.key, limit, valid)) this.items.set(key, position);
  }
  save() {
    for (const sample of this.mounted.values()) sample();
    if (!this.items.size) return;
    saveView(this.key, JSON.stringify([...this.items]));
  }
  private put(key: string, position: Position) {
    this.items.delete(key);
    this.items.set(key, position);
    if (this.items.size > limit) this.items.delete(this.items.keys().next().value!);
  }
  copy(pane: string, tab: string, destination: string, target: string) {
    if (pane === destination && tab === target) return;
    const key = pane + "/" + tab;
    this.mounted.get(key)?.();
    const position = this.items.get(key);
    if (position) this.put(destination + "/" + target, { ...position });
  }
  open(pane: string, tab: string, entry: Entry) {
    const key = pane + "/" + tab;
    const file = entry.id,
      digest = entry.asset!.digest;
    const last = this.items.get(key);
    let current: Position =
      last?.file === file && last.digest === digest
        ? last
        : { file, digest, page: 1, zoom: 100, x: 0, y: 0 };
    return {
      get position() {
        return current;
      },
      mount: (sample: () => void) => {
        this.mounted.set(key, sample);
        return () => {
          if (this.mounted.get(key) !== sample) return;
          this.mounted.delete(key);
          sample();
        };
      },
      show: (page: number, zoom: PdfZoom) => {
        current =
          page === current.page ? { ...current, zoom } : { file, digest, page, zoom, x: 0, y: 0 };
        this.put(key, current);
      },
      pan: (x: number, y: number) => {
        if (x === current.x && y === current.y) return;
        current = { ...current, x, y };
        this.put(key, current);
      },
    };
  }
}
export type PdfReading = ReturnType<PdfPositions["open"]>;
