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
  With `distinctPassages`, each group includes `passageCount` before limits
  and at most one hit per passage. Supply `expanded: new Map([[id, 14]])`
  to override `perDocument` for a specific group without changing its rank.
  Rank favors title, then author, then body, with diminishing returns for
  repeated terms and a preference for shorter passages. Groups use the best
  passage score. Equal scores retain source order. Use `order: "passage"`
  to rank documents while keeping hits within each in reading order.
- `preview` retrieves nearby paragraphs and adjacent matching passages for
  one indexed revision. An unavailable revision or uncertain quote match
  returns no context. Keep the original excerpt as a fallback.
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

## Library search

`LibrarySearch` creates a worker for the active profile. Reuse one client
per library and await each write so typing can interleave with indexing.
The [prototypes](../search-study/README.md) use the lower-level
`new SearchClient(documents, worker)` with an explicitly bundled worker.

```ts
import { LibrarySearch } from "@workbench/search/library";

const client = new LibrarySearch();
for (const doc of documents) await client.upsert(doc);
const result = await client.search('"the river"', { distinctPassages: true });
client.remove("book-8");
client.dispose();
```

A newer query rejects the previous promise with `AbortError`. The worker
finishes its current query and takes only the latest waiting input.
Unquoted queries without word matches retry as substrings. The optional
`distinctPassages` flag limits repeated excerpts without changing totals.

Reject outdated revisions before rendering or jumping to a passage.
Dispose and discard all results on sign-out or any account change.
