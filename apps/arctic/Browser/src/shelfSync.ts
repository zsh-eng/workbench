import { edits, type Article } from "./articles";
import type { RecordStorage } from "./sync/storage";
import type { Session } from "./sync/session";
import type { Outcome } from "./typography/ReadingDecisions";

// Per-article records keep unrelated offline moves independent. The native
// journal accepts session/ records and only decodes visits and positions.
// A concurrent reorder must never overwrite a reading decision.
const rankPrefix = "session/queue/";
const decisionPrefix = "session/decision/";
export type ShelfRecord = { rank?: number; outcome?: "dnf" | "finished" };
export function shelfRecords(store: RecordStorage) {
  const byId = new Map<string, ShelfRecord>();
  for (const key of store.keys()) {
    const rank = key.startsWith(rankPrefix);
    if (!rank && !key.startsWith(decisionPrefix)) continue;
    const id = key.slice((rank ? rankPrefix : decisionPrefix).length);
    const row = store.view(key);
    if (!row || row.isDeleted) continue;
    try {
      const v = JSON.parse(row.value);
      if (rank && Number.isFinite(v?.rank))
        byId.set(id, { ...byId.get(id), rank: v.rank });
      if (!rank && (v?.outcome === "dnf" || v?.outcome === "finished"))
        byId.set(id, { ...byId.get(id), outcome: v.outcome });
    } catch {
      /* An invalid item does not hide the rest of the queue. */
    }
  }
  return byId;
}

export function outcome(article: Article, item?: ShelfRecord): Outcome {
  if (!article.archived) return "saved";
  return item?.outcome ?? "archived";
}
export function queueIds(
  articles: Article[],
  records: Map<string, ShelfRecord>,
) {
  return articles
    .flatMap((a) => {
      const item = records.get(a.id);
      return a.saved && !a.archived && item?.rank !== undefined
        ? [{ id: a.id, rank: item.rank }]
        : [];
    })
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
    .map((a) => a.id);
}
const change = (id: string, item?: ShelfRecord) => ({
  key: rankPrefix + id,
  value: JSON.stringify(item ?? {}),
  isDeleted: !item,
});

// Generate the rank between the two neighbours in the requested order.
// Re-space only when adjacent ranks are tied (concurrent adds) or the
// floating-point interval is exhausted.
export async function moveQueued(
  session: Session,
  id: string,
  order: string[],
) {
  const at = order.indexOf(id);
  const records = shelfRecords(session.reading);
  const rank = (key: string | undefined) => {
    return key ? records.get(key)?.rank : undefined;
  };
  const before = rank(order[at - 1]);
  const after = rank(order[at + 1]);
  const next =
    before === undefined
      ? (after ?? 1) - 1
      : after === undefined
        ? before + 1
        : (before + after) / 2;
  const changes =
    at < 0
      ? [change(id)]
      : Number.isFinite(next) &&
          (before === undefined || before < next) &&
          (after === undefined || next < after)
        ? [change(id, { rank: next })]
        : order.map((key, rank) => change(key, { rank }));
  await session.reading.write(changes);
  session.syncSoon(250);
}

export async function setOutcome(
  session: Session,
  id: string,
  status: Outcome,
  restore?: ShelfRecord,
) {
  const decision =
    status === "dnf" || status === "finished" ? status : undefined;
  const rank = status === "saved" ? restore?.rank : undefined;
  await session.arctic.editWithReading(
    "library/" + id,
    edits.archive(status !== "saved"),
    session.reading,
    [
      change(id, rank === undefined ? undefined : { rank }),
      {
        key: decisionPrefix + id,
        value: JSON.stringify({ outcome: decision }),
        isDeleted: !decision,
      },
    ],
  );
  session.syncSoon(250);
}
