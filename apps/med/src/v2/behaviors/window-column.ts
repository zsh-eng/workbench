export type Column = "threads" | "inspector" | "review" | "changes" | "notes";

// The requested width belongs to the reader. A temporary constraint from a
// narrow split can make it smaller without overwriting their choice.
export function columnSize(kind: Column, available: number, requested?: number) {
  const list = kind === "threads";
  // Leave at least 600px to share between the transcript and its panel.
  const min = list ? 220 : 280;
  const max = list
    ? Math.max(min, Math.min(440, available - 600))
    : Math.max(min, Math.floor(available / 2), available - 320);
  const initial = list
    ? 272
    : kind === "review"
      ? Math.min(available * 0.62, 860, Math.max(available / 2, available - 400))
      : Math.min(available * 0.48, kind === "inspector" ? 300 : 440);
  const desired = requested !== undefined && Number.isFinite(requested) ? requested : initial;
  return { min, max, width: Math.max(min, Math.min(max, Math.round(desired))) };
}
