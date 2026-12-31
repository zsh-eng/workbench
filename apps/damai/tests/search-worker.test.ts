import { afterEach, expect, it, vi } from "vite-plus/test";
import { SearchClient } from "../src/search/client";
import { createIndexHandler, type Request, type Response } from "../src/search/controller";
import type { SearchHit } from "../src/search";

const entries = Array.from({ length: 522 }, (_, i) => ({
  id: String(i),
  text: "All lines " + i + " [[Page 30]]",
  path: "Page " + i + ".md",
  updatedAt: i,
}));

afterEach(() => vi.unstubAllGlobals());

it("yields to a newer keystroke mid-query, preserves write order and rejects stale revisions", async () => {
  const replies: Response[] = [];
  const done = Promise.withResolvers<void>();
  let now = 0;
  let interrupt = false;
  const handle = createIndexHandler(
    (reply) => {
      replies.push(reply);
      if (reply.request === 1) interrupt = true;
      if (reply.request === 6) done.resolve();
    },
    () => {
      if (interrupt) {
        interrupt = false;
        handle({ type: "search", request: 3, revision: 1, query: "lines 400", options: {} });
        handle({
          type: "write",
          request: 4,
          revision: 2,
          reset: false,
          entries: [],
          removed: ["400"],
        });
        handle({ type: "search", request: 5, revision: 1, query: "lines 400", options: {} });
        handle({ type: "metadata", request: 6, revision: 2, id: "400" });
      }
      return Promise.resolve();
    },
    () => (now += 9),
  );
  handle({ type: "write", request: 1, revision: 1, reset: true, entries, removed: [] });
  handle({ type: "search", request: 2, revision: 1, query: "lines", options: {} });
  await done.promise;
  expect(replies.map((r) => r.request)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(replies[1]?.value).toEqual([]);
  expect(replies[4]?.error).toContain("refresh");
  expect(replies[5]).toEqual({ request: 6, revision: 2, value: undefined });
});

it("batches writes, excludes extra payloads and resolves superseded searches even before a reply", async () => {
  const messages: Request[] = [];
  class InMemoryWorker {
    onmessage?: (e: { data: Response }) => void;
    receive = createIndexHandler(
      (data) => this.onmessage?.({ data }),
      () => Promise.resolve(),
    );
    postMessage(op: Request) {
      messages.push(op);
      this.receive(structuredClone(op));
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", InMemoryWorker);
  const client = new SearchClient();
  const writes = client.replace(entries.map((entry) => ({ ...entry, nonCloneable: () => false })));
  const stale = client.search("lines");
  const next = client.search("lines 400");
  expect(await stale).toEqual([]);
  expect((await next).map((hit: SearchHit) => hit.id)).toEqual(["400"]);
  await writes;
  expect(messages.filter((m) => m.type === "write")).toHaveLength(5);
  expect((await client.backlinks("30")).length).toBe(entries.length);
  expect((await client.resolve("0", "Page 30")).targetId).toBe("30");
  expect((await client.outgoing("0"))[0]?.targetId).toBe("30");
  // Each surface supersedes only its own work, including a dismissal before
  // the worker has started reading either request.
  const old = client.search("page", {}, "sidebar");
  const completion = client.search('file:"Page 18.md"', { mode: "open" });
  const sidebar = client.search("lines 400", {}, "sidebar");
  expect(await old).toEqual([]);
  expect((await completion)[0]?.id).toBe("18");
  expect((await sidebar)[0]?.id).toBe("400");
  const visible = client.search("lines 401");
  const hidden = client.search("lines", {}, "sidebar");
  client.cancel("sidebar");
  expect(await hidden).toEqual([]);
  expect((await visible)[0]?.id).toBe("401");
  const cancelled = client.search("page");
  client.cancel();
  expect(await cancelled).toEqual([]);
  await client.update([{ ...entries[0]!, text: "changed" }], ["400"]);
  expect((await client.search("changed"))[0]?.id).toBe("0");
  expect(await client.metadata("400")).toBeUndefined();
  const draft = "🐚\n\n## Shore\n\nSecond\n------\n\n~~~\n# Fenced";
  const headings = await client.draftHeadings(draft);
  expect(headings.map((h) => [h.title, draft.slice(h.from, h.to)])).toEqual([
    ["Shore", "## Shore"],
    ["Second", "Second\n------"],
  ]);
  expect((await client.metadata("0"))?.headings).toEqual([]);
  expect(await client.search("Shore")).toEqual([]);
  const pending = client.search("lines");
  const refresh = client.search("lines", {}, "sidebar");
  client.dispose();
  expect(await pending).toEqual([]);
  expect(await refresh).toEqual([]);
  await expect(client.search("after")).rejects.toMatchObject({ name: "AbortError" });
});
