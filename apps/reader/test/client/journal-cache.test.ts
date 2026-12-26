import { expect, it, vi } from "vite-plus/test";
import { db } from "@/data/database";
import { refreshHistory, invalidHistoryId } from "@/data/journal";
import { readerApiFetch } from "@/lib/shared-fetch";
import { computeFileId } from "@/lib/files/file-id";
import { HISTORY_TYPE } from "@workbench/reader-history/wire";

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
    const history = { version: 1, books: [work] };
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
  },
);
