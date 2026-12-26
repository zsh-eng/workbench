import { expect, it, vi } from "vite-plus/test";
import { db } from "@/data/database";
import { refreshHistory, invalidHistoryId, importedHistory, cachedHistory } from "@/data/journal";
import { readerApiFetch } from "@/lib/shared-fetch";
import { computeFileId } from "@/lib/files/file-id";
import { HISTORY_TYPE } from "@workbench/reader-history/wire";

vi.mock("@/lib/shared-api", () => ({
  SHARED_STORAGE_SUFFIX: ":test",
  syncProfile: { userId: "test", signal: new AbortController().signal },
}));
vi.mock("@/lib/shared-fetch", () => ({ readerApiFetch: vi.fn() }));

it.each([true, undefined] as const)(
  "reprojects an older cached revision once (previously invalid %s)",
  async (invalid) => {
    await db.delete();
    await db.open();
    const work = {
      id: "old",
      title: "Pages",
      author: "Writer",
      libby: [],
      cover: null,
      goodreads: { shelf: "read", readCount: 2, dateRead: null, rating: null, review: "" },
      playBooks: { titles: ["Pages"], marks: [] },
    };
    const history = { version: 1 as const, books: [work] };
    const text = JSON.stringify(history);
    const blob = new Blob([text]);
    const fileId = await computeFileId(blob);
    await db.journalImports.put({
      id: "revision",
      fileId,
      invalid,
      projection: invalid ? undefined : 2,
    });
    const catalogue = () =>
      Response.json({ files: [{ id: fileId, mediaType: HISTORY_TYPE, fileSize: blob.size }] });
    const send = vi
      .mocked(readerApiFetch)
      .mockReset()
      .mockResolvedValueOnce(catalogue())
      .mockResolvedValueOnce(new Response(text))
      .mockResolvedValueOnce(catalogue());
    await refreshHistory();
    expect(await invalidHistoryId()).toBeNull();
    expect((await db.journalImports.get("account"))?.history).toEqual(history);
    await refreshHistory();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenNthCalledWith(2, "/api/files/" + fileId, { timeoutMs: 120_000 });

    // A second IDB read would clone the entire account history, including all covers.
    const loaded = cachedHistory();
    expect(loaded?.fileId).toBe(fileId);
    expect(await importedHistory()).toBe(loaded);

    // Simulate a second tab replacing the snapshot, then removing it.
    const next = { ...history, books: [] };
    const nextId = await computeFileId(new Blob([JSON.stringify(next)]));
    await db.journalImports.put({ id: "account", fileId: nextId, history: next });
    await db.journalImports.put({ id: "revision", fileId: nextId, projection: 4 });
    expect(await importedHistory()).toEqual({ ...next, fileId: nextId });
    // An older projection may lack sources even though the raw file ID
    // is the same. A second tab can rebuild it from those exact bytes.
    await db.journalImports.put({ id: "revision", fileId, projection: 3 });
    await db.journalImports.put({ id: "account", fileId, history: next });
    expect((await importedHistory())?.books).toHaveLength(0);
    await db.journalImports.put({ id: "account", fileId, history: loaded! });
    await db.journalImports.put({ id: "revision", fileId, projection: 4 });
    expect((await importedHistory())?.books).toHaveLength(1);
    await db.journalImports.delete("account");
    await db.journalImports.delete("revision");
    expect(await importedHistory()).toBeNull();
  },
);
