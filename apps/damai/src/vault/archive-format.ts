// Shared by the streaming SQLite codec and the bounded WebCrypto codec.
import { z } from "zod/mini";
export const magic = "DAMAI\x00\x01\n";
export const header = z.strictObject({
  source: z.uuid(),
  revision: z.int().check(z.nonnegative()),
  settings: z.unknown(),
});
const checkpoint = z.strictObject({
  id: z.string(),
  at: z.int().check(z.nonnegative()),
  text: z.string(),
});
export type RestorePoint = z.infer<typeof checkpoint>;
export function checkpointReader(notes: Set<string>) {
  const records = new Map<string, { at: number; count: number }>();
  return (value: unknown) => {
    const point = checkpoint.parse(value);
    const last = records.get(point.id);
    if (
      !notes.has(point.id) ||
      !point.text.isWellFormed() ||
      point.text.includes("\r") ||
      (last && (last.count >= 30 || last.at >= point.at))
    )
      throw Error("Invalid recovery checkpoint.");
    records.set(point.id, { at: point.at, count: (last?.count ?? 0) + 1 });
    return point;
  };
}
