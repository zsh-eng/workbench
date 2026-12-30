import { test, expect } from "bun:test";
import { SearchClient, type Reply, type Request } from "../src/client";
import type { SearchResults } from "../src/types";

const empty: SearchResults = { total: 0, matchedDocuments: 0, groups: [] };
function fixture() {
  const requests: Request[] = [];
  const worker = {
    onmessage: (_e: { data: Reply }) => {},
    onerror: () => {},
    postMessage: (request: Request) => {
      requests.push(request);
    },
    stopped: false,
    terminate() {
      this.stopped = true;
    },
  };
  const client = new SearchClient([], worker as unknown as Worker);
  return { requests, client, worker, send: (data: Reply) => worker.onmessage({ data }) };
}

test("coalesce while opening and while busy, ignore a duplicate and dispose", async () => {
  const { requests, client, worker, send } = fixture();
  const canceled = (p: Promise<unknown>) =>
    p.then(
      () => "resolved",
      (e) => e.name,
    );
  const a = canceled(client.search("cha"));
  const b = canceled(client.search("chap"));
  expect(requests.length).toBe(1);
  expect(await a).toBe("AbortError");
  send({ type: "ready" });
  expect(requests[1]).toMatchObject({ id: 2, query: "chap" });
  const c = canceled(client.search("chapt"));
  const options = { caseSensitive: true };
  const d = client.search("chapter", options);
  options.caseSensitive = false;
  expect(requests.length).toBe(2);
  expect(await Promise.all([b, c])).toEqual(["AbortError", "AbortError"]);
  send({ type: "results", id: 2, results: empty });
  expect(requests[2]).toMatchObject({ id: 4, query: "chapter", options: { caseSensitive: true } });
  send({ type: "results", id: 2, results: empty });
  send({ type: "results", id: 4, results: { ...empty, total: 21 } });
  expect((await d).total).toBe(21);
  expect(requests.length).toBe(3);
  const e = canceled(client.search("chapter one"));
  client.dispose();
  client.dispose();
  send({ type: "results", id: 5, results: empty });
  expect(await e).toBe("AbortError");
  expect(await canceled(client.search("chapter two"))).toBe("AbortError");
  expect(worker.stopped).toBe(true);
});

test("failed opening, worker errors and message errors release pending queries", async () => {
  for (const fail of ["open", "worker", "response"]) {
    const { client, send, worker } = fixture();
    const lookup = client.search("Alice");
    if (fail !== "open") send({ type: "ready" });
    if (fail === "worker") worker.onerror();
    else send({ type: "error" });
    const errorMessage = (e: Error) => e.message;
    expect(await lookup.catch(errorMessage)).toBe("Search unavailable");
    expect(await client.search("Rabbit").catch(errorMessage)).toBe("Search unavailable");
    expect(worker.stopped).toBe(true);
  }
});

test("incremental indexing, removal during a query and disposal", async () => {
  const { requests, client, send } = fixture();
  send({ type: "ready" });
  const book = { id: "a", passages: [{ id: "0", text: "A rabbit" }] };
  const first = client.upsert(book);
  expect(requests[1]).toEqual({ type: "upsert", id: 1, document: book });
  send({ type: "indexed", id: 1 });
  await first;
  const stale = client.search("rabbit").catch((e: Error) => e.name);
  client.remove("a");
  expect(requests[3]).toEqual({ type: "remove", documentId: "a" });
  expect(await stale).toBe("AbortError");
  const fresh = client.search("rabbit");
  send({ type: "results", id: 2, results: { ...empty, total: 1 } });
  send({ type: "results", id: 3, results: empty });
  expect(await fresh).toEqual(empty);
  const outstanding = client.upsert(book).catch((e: Error) => e.name);
  client.dispose();
  expect(await outstanding).toBe("AbortError");
});

test("a preview neither replaces the active query nor waits forever after disposal", async () => {
  const { client, send, requests } = fixture();
  send({ type: "ready" });
  const results = client.search("one");
  const search = requests.at(-1)!;
  if (search.type !== "search") throw new Error("Expected search");
  const preview = client.preview({
    documentId: "a",
    revision: "b",
    query: "one",
    caseSensitive: false,
    passageId: "1",
  });
  send({ type: "results", id: search.id, results: empty });
  expect(await results).toBe(empty);
  client.dispose();
  expect(await preview).toBeUndefined();
});
