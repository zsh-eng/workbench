export type Column = "threads" | "workspace";

// The requested width belongs to the reader. A temporary constraint from a
// narrow split can make it smaller without overwriting their choice.
export function columnSize(kind: Column, available: number, requested?: number) {
  const list = kind === "threads";
  // Leave at least 600px to share between the transcript and its panel.
  const min = list ? 220 : 280;
  const max = list
    ? Math.max(min, Math.min(440, available - 600))
    : Math.max(min, Math.floor(available / 2), available - 320);
  const initial = list ? 272 : Math.min(available * 0.5, 860);
  const desired = requested !== undefined && Number.isFinite(requested) ? requested : initial;
  return { min, max, width: Math.max(min, Math.min(max, Math.round(desired))) };
}
