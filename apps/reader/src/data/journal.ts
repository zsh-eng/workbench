import { historyFile, type ImportedHistory } from "@workbench/reader-history";
import { HISTORY_BYTES, HISTORY_TYPE } from "@workbench/reader-history/wire";
import { syncProfile } from "@/lib/shared-api";
import { readerApiFetch } from "@/lib/shared-fetch";
import { computeFileId, parseFileId } from "@/lib/files/file-id";
import { db, isNotDeleted } from "./database";
export { historyFile, type ImportedHistory };

// Keep the original local import separate. Never publish it implicitly on login.
export const accountHistory = !!syncProfile?.userId;
type Snapshot = ImportedHistory & { fileId?: string };
// A previous client may have stripped a new source or rejected the entire
// file. Re-read the same verified bytes once when the projection changes.
const projection = 4;
let lastHistory: Snapshot | null | undefined;
export function cachedHistory() {
  return lastHistory;
}

export async function importedHistory(): Promise<Snapshot | null> {
  // Revalidate the small revision row on every visit. Read it in the same
  // transaction as a cache miss so another tab can't change the projection
  // between reads. Device-only imports have no revision.
  return db.transaction("r", db.journalImports, async (tx) => {
    if (accountHistory) {
      const revision = await tx.journalImports.get("revision");
      const verifiedId =
        revision?.id === "revision" && !revision.invalid && revision.projection === projection
          ? revision.fileId
          : undefined;
      if (verifiedId && lastHistory?.fileId === verifiedId) return lastHistory;
      const remote = await tx.journalImports.get("account");
      if (remote?.history) {
        const snapshot = { ...remote.history, fileId: remote.fileId };
        // An older projection stays readable offline but must not be reused
        // when another tab reprojects the same file.
        lastHistory = verifiedId && remote.fileId === verifiedId ? snapshot : undefined;
        return snapshot;
      }
    }
    return (lastHistory = (await tx.journalImports.get("history"))?.history ?? null);
  });
}

// Unlike a record sync pass, a cover-rich snapshot can be tens of megabytes.
// Serialize only history transfers, leaving progress and highlight sync free.
function exclusive(work: () => Promise<void>) {
  const locks = typeof navigator !== "undefined" && navigator.locks;
  return locks ? locks.request("reader-history:" + db.name, work) : work();
}
async function api(path: string, init?: RequestInit) {
  const response = await readerApiFetch("/api/files" + path, {
    ...init,
    timeoutMs: 120_000,
  });
  if (!response.ok) throw Error("History request failed (" + response.status + ")");
  return response;
}
async function cacheAccount(snapshot: Snapshot | null) {
  syncProfile?.signal.throwIfAborted();
  await db.transaction("rw", db.journalImports, async (tx) => {
    if (snapshot?.fileId) {
      const { fileId, ...history } = snapshot;
      await tx.journalImports.put({ id: "account", history, fileId });
      await tx.journalImports.put({ id: "revision", fileId, projection });
    } else {
      await tx.journalImports.delete("account");
      await tx.journalImports.delete("revision");
    }
  });
  lastHistory = snapshot ?? (await db.journalImports.get("history"))?.history ?? null;
}
export async function invalidHistoryId() {
  const revision = await db.journalImports.get("revision");
  return revision?.id === "revision" && revision.projection === projection && revision.invalid
    ? revision.fileId
    : null;
}

export function refreshHistory() {
  return exclusive(async () => {
    const response = await api("?history=1");
    const { files } = (await response.json()) as {
      files: { id: string; mediaType: string; fileSize: number }[];
    };
    if (!Array.isArray(files) || files.length > 1) throw Error("Invalid history catalogue");
    const current = await db.journalImports.get("revision");
    const file = files[0];
    if (!file) {
      if (current) await cacheAccount(null);
      return;
    }
    if (file.mediaType !== HISTORY_TYPE || file.fileSize > HISTORY_BYTES)
      throw Error("Unexpected history file");
    const fileId = parseFileId(file.id);
    if (
      current?.id === "revision" &&
      current.fileId === fileId &&
      current.projection === projection
    )
      return;
    const blob = await (await api("/" + fileId)).blob();
    if (blob.size !== file.fileSize || (await computeFileId(blob)) !== fileId)
      throw Error("Incomplete history");
    // A byte-verified file can still have an unsupported schema. Keep the
    // previous cache readable and offer removal without downloading it again.
    const text = await blob.text();
    let history: ImportedHistory;
    try {
      history = historyFile.parse(JSON.parse(text));
    } catch (e) {
      if (!(e instanceof SyntaxError || (e instanceof Error && e.name === "ZodError"))) throw e;
      syncProfile?.signal.throwIfAborted();
      await db.journalImports.put({ id: "revision", fileId, projection, invalid: true });
      return;
    }
    await cacheAccount({ ...history, fileId });
  });
}

export async function replaceHistory(file: File) {
  const history = historyFile.parse(JSON.parse(await file.text()));
  if (accountHistory)
    return exclusive(async () => {
      const body = new Blob([JSON.stringify(history)], { type: HISTORY_TYPE });
      if (body.size > HISTORY_BYTES) throw new RangeError("History exceeds 32 MiB");
      const fileId = await computeFileId(body);
      const saved = await api("/history", { method: "PUT", body });
      if (((await saved.json()) as { id: string }).id !== fileId)
        throw Error("Unexpected history ID");
      await cacheAccount({ ...history, fileId });
    });
  await db.journalImports.put({ id: "history", history });
  lastHistory = history;
}
export async function removeHistory(fileId?: string) {
  if (accountHistory && fileId)
    return exclusive(async () => {
      await api("/" + parseFileId(fileId), { method: "DELETE" });
      if ((await db.journalImports.get("revision"))?.fileId === fileId) await cacheAccount(null);
    });
  await db.journalImports.delete("history");
  lastHistory = null;
}

export async function journalRecords() {
  const [books, states, sessions, highlights, notes] = await Promise.all([
    db.books.toArray(),
    db.readingState.toArray(),
    db.readingSessions.toArray(),
    db.highlights.toArray(),
    db.notes.toArray(),
  ]);
  return {
    readAt: Date.now(),
    books: books.filter(isNotDeleted),
    states: states.filter(isNotDeleted),
    sessions: sessions.filter(isNotDeleted),
    highlights: highlights.filter(isNotDeleted),
    notes: notes.filter(isNotDeleted),
  };
}
