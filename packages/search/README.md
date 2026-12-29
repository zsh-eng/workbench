# @workbench/search

A dependency-free, in-memory index for books and articles. Each caller owns
the source text, account boundary and index lifetime. Supply only authorized
local copies. Remove documents when access changes and clear the index on
profile switches or sign-out. The engine does no I/O.

```ts
import { SearchIndex } from "@workbench/search";

const index = new SearchIndex([
  {
    id: "book-8",
    revision: "v3",
    title: "An economic history",
    author: "C. Yu",
    passages: [
      { id: "chapter-4/p1", offset: 500, text: "US policy after the Industrial Revolution." },
    ],
  },
]);
const result = index.search('"industrial revolution" US', { limit: 10 });
const hit = result.groups[0]?.hits[0];
if (hit) {
  const match = hit.snippet.slice(hit.start - hit.snippetStart, hit.end - hit.snippetStart);
}
```

## Search behavior

- Words mode requires every clause in one passage, in any order. Double
  quotes preserve order, spacing after normalization, and punctuation.
  Common words count. An unfinished quote works during typing.
- `mode: "substring"` keeps the same query syntax and permits partial words.
  `mode: "literal"` treats the query, quotes included, as one substring.
  For Find, add `documentId`, `metadata: false` and `order: "source"`.
- `caseSensitive: true` preserves capitalization independently of accent
  folding and typography. The analyzer uses Unicode compatibility
  decomposition, removes U+0300–036F accents, maps smart punctuation,
  skips soft hyphens and collapses whitespace. It is locale neutral.
  Letters, marks, numbers and underscores form words. Han, kana, Thai,
  Lao, Khmer and Myanmar use substring matching without dictionary segmentation.
- Each title and author is a separate passage. The caller chooses body
  passage boundaries, usually one paragraph. Nothing matches across passages.
  Source order follows insertion order, then title, author and body order.
- One hit represents an occurrence of the first clause. Overlapping hits
  count. Results include exact totals before the group limit (50) and
  per-document hit limit (3). A zero limit requests counts without snippets.
  Rank favors title, then author, then body, with diminishing returns for
  repeated terms and a preference for shorter passages. Groups use the best
  passage score. Equal scores retain source order.
- All offsets include the optional source offset, in UTF-16 units with an
  exclusive end. Snippets are original text. Render their merged ranges as
  plain text, relative to `snippetStart`. Check the document revision before
  jumping into a source that may have changed.

## Implementation and limits

Each document has an immutable segment. `upsert(doc)` builds its replacement
before swapping it in. `remove(id)` releases that segment and `clear()` releases
all segments. No other document needs rebuilding. Keep segments below 2³²
folded code units including passage separators.

The sorted term dictionary stores 32-bit hashes and byte offsets into delta
encoded positional lists. Lookup selects the shortest posting stream across
all required words, then verifies the clause and remaining terms on the
candidate passage. A collision can only add candidates. Other modes and
queries with no indexed words scan normalized text. Source offset changes
are sparse. Only selected results materialize snippets. `stats().indexBytes`
counts typed arrays, excluding strings, temporary build maps and object overhead.
Use a worker for large corpora. Exact counts still visit frequent matches.

## Replay

From the repository root run

```sh
bun test packages/search/test
SEARCH_SEED=42 bun test packages/search/test
SEARCH_TRACE=/tmp/search-trace.json bun run heavy bun packages/search/bench.ts
```

The benchmark generates 300 documents with 100 synthetic body paragraphs
each. Set `SEARCH_BENCH_DOCUMENTS` to change the size. It reports construction
time, replacement costs and 15 alternating timed runs per query. The scan
uses substring mode over the same normalized passages. For these specific
queries the harness verifies identical returned results before timing.
Timings include exact counts and up to 10 groups of two snippets, excluding
UI, workers, IPC and storage. The optional trace uses Chrome trace events.

## Browser study

The [Reader and Arctic prototypes](../search-study/README.md) use
`SearchClient` from `@workbench/search/client`. The study build emits
`search.worker.js` beside the main entry. A host with a different output
layout may pass its own dedicated Worker as the second argument.

```ts
const client = new SearchClient(documents);
try {
  const results = await client.search('"the river"', { limit: 10 });
  // Render only if the input and account still match.
} finally {
  client.dispose();
}
```

Keep one client for the lifetime of a search view, with one active input.
A newer request rejects the previous promise with `AbortError`. While the
worker finishes a query, the client keeps only the latest waiting input.
Closing the client terminates its worker and rejects any pending request.

This adapter sends one snapshot to a worker. It does not persist the index
or stream library updates. For an account library, read locally authorized
passages inside the worker in batches. Use `upsert` and `remove` for changes.
Reject outdated revisions before rendering or jumping to a passage.
Dispose and discard all results on sign-out or any account change.
