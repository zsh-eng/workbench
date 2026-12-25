# Card Markdown in a worker, Mermaid with Pele — 9 November 2026

## Changes

- Card Markdown renders in a Web Worker (`src/lib/markdown`), not on the
  main thread during React's render. The first load no longer includes
  remark, KaTeX or a highlighter.
- KaTeX and the highlighter load in the worker only for cards that need them.
  KaTeX's CSS loads with the first card that has maths, before that card
  shows.
- `@pierre/highlights` 0.4.0 replaces `rehype-highlight` (highlight.js) and
  `@highlightjs/cdn-assets`. Code has Rosé Pine Dawn colors in the light
  theme and Rosé Pine Moon, the earlier colors, in the dark theme.
- `pele` 1.6.0, as in Med, draws ` ```mermaid ` blocks on review, in
  the card form's Preview and in Elements.
- The card form has a Preview toggle: both sides as review shows them. A tap
  on a side, outside its links and buttons, returns to its text.
- Small fixes: display maths and other text outside `p` and `li` use the
  foreground color in the dark theme; a wide table scrolls in the card; web
  links open in a new tab; a link with another scheme (`javascript:`,
  `data:`) or a relative path is inert text, where it was a live link
  before.

`decode-named-character-reference` and `hast-util-from-html-isomorphic` were
direct dependencies only so that `vite.config.ts` could alias their non-DOM
builds for the worker, as Med did. Both went with remark on 21 November
(below).

## Parity

The old pipeline and the new renderer gave the same text and element
structure for 237 distinct card sides: the 160-card benchmark set (8 kinds),
the Elements samples and 19 edge cases (footnotes, task lists, autolinks,
entities, raw HTML, `\(…\)`, unclosed `$`, ` ```math `, cloze markers,
relative and data images). Highlight spans, the table wrapper and link
attributes were excluded. Two differences found on the way were fixed:
`$$` blocks and ` ```math ` fences.

## Measurements

Production builds of `020f62b2` (before) and this branch (after), served by
`vite preview`. Apple silicon Mac, Chromium from Playwright, service
workers blocked. The machine ran other sessions' work; the load average is
given with each pair.

Bundle (`dist/index.html`'s scripts and styles):

|                                |    Before |     After |
| ------------------------------ | --------: | --------: |
| First load, minified           |  1,724 kB |  1,092 kB |
| First load, gzip               |    510 kB |    323 kB |
| Vendor chunk                   |  1,368 kB |    749 kB |
| All JS and CSS (lazy included) |  2,242 kB |  3,446 kB |
| Precache                       | 2,139 KiB | 3,315 KiB |

The lazy total grows: the worker (192 kB), KaTeX in the worker (431 kB),
the highlighter with its WebAssembly (475 kB) and Pele's diagram types. A
device downloads them once, at install.

Timings with `bun run kit time`, the 160-card set from
`tests/kit/markdown-cards.ts` (fixed card IDs, so both builds show the same
cards), CPU 4× slower:

| Measure (median of runs)                          | Before |  After |  Load |
| ------------------------------------------------- | -----: | -----: | ----: |
| Phone, navigation to first card painted (10 runs) | 340 ms | 221 ms |     6 |
| Same, second pair                                 | 523 ms | 404 ms | 13–20 |
| Main-thread blocking in the first 3 s (6 runs)    |  61 ms |   0 ms | 11–15 |
| Same, second pair                                 |  35 ms |   0 ms |   6–8 |
| Desktop, Good to next card painted (30 runs)      |  34 ms |  37 ms | 31–38 |
| Same, second pair                                 |  25 ms |  34 ms | 31–34 |

Grade to next card did not change measurably. The machine load during that
pair was high, and both builds paint the next card from a cache.

```sh
# From the root, build and serve the assets.
bun run heavy bun run build:spaced2
bun run --cwd apps/spaced2 vp preview --host 127.0.0.1 --port 5265 --strictPort

# In a second terminal at the root
E2E_PORT=5265 bun run heavy bun run kit time / --before apps/spaced2/tests/kit/markdown-cards.ts \
  --steps apps/spaced2/tests/kit/review-first-card.ts --throttle 4 --runs 10 --warmup 2
```

Other steps: `review-next-card.ts` (with `--desktop`) and
`review-long-tasks.ts`.

## Limits

- A card shows empty for the worker's first render, a few milliseconds,
  when it was not preloaded: the first card on open, and a card just edited.
- Pele fits a diagram to the card's width. A tall diagram scrolls in the
  card; Full screen shows it larger.
- Without a worker, or when a render fails, a card shows its source text.
  A failed render is not cached; the card's next request tries again.

# Pierre Words in place of remark — 21 November 2026

## Changes

- The worker parses cards with Pierre Words, a WebAssembly Markdown renderer,
  in place of remark, remark-gfm, remark-math and remark-rehype. It is Med's
  patched build, now in `packages/markdown-words` so that both apps can use
  one copy. Words writes the markup that remark wrote, so the worker's own
  steps (links, images, tables, code, Mermaid) did not change.
- KaTeX renders each formula to a string, which takes its place in the card's
  HTML, in place of rehype-katex, which parsed KaTeX's HTML back into a tree.
  The worker keeps the HTML of its last 256 formulas.
- remark, its plugins, rehype-katex, rehype-stringify, unified and the two
  aliases in `vite.config.ts` go. `hast-util-to-html` writes the HTML.

## Parity

All 8,299 cards in the 19 September production backup
(`production-backups.local/2026-09-19-final`), 14,911 distinct sides, and the
277 sides of the benchmark set, the Elements samples and edge cases, rendered
with both pipelines:

- 14,875 real sides gave the same HTML, byte for byte; 33 more the same DOM
  (KaTeX's own `<path/>` where rehype-katex wrote `<path></path>`, a fence's
  trailing newline in KaTeX's TeX annotation, CRLF line ends).
- 3 differ, and Words reads each better. Two cards about the MIPS `$ra`
  register ("we retrieve $ra … before doing jr $ra") are text, where remark
  made the words between two registers a formula. A card with `$$` before a
  code fence that holds the closing `$$` shows the `$$` and the code, where
  remark showed a KaTeX error.
- In the edge cases, "Costs $5 and $10" is text, where remark made "5 and " a
  formula. Footnotes are numbered (`#user-content-fn-2`), where remark used
  their labels (`#user-content-fn-long`); the links work and the text is the
  same.

`src/lib/markdown/render.test.ts` keeps remark's HTML for a sample of each
kind.

## Measurements

Apple silicon Mac, load average 1.4–1.9.

Rendering in Bun, both pipelines with highlighting and KaTeX, a fresh process
for each run (three runs, all within 3 ms of these; the backup, one run):

| Measure                                  |   remark |  Words |
| ---------------------------------------- | -------: | -----: |
| The 160-card set (320 sides), first time |   166 ms |  45 ms |
| The same set again                       |    89 ms |  10 ms |
| The first card, from cold                |   5.1 ms | 4.2 ms |
| All 14,911 sides of the backup           | 1,691 ms | 202 ms |

Parsing alone, the 320 sides, warm: 40 ms with remark, 2.5 ms with Words.
Words' 99 kB module loads in about 2 ms; decoding its base64 with
`Uint8Array.from` had taken 3.7 ms of that, and `words.ts` now decodes in a
loop or with `Uint8Array.fromBase64`.

Production builds of `0dab3c79` (before) and this change (after):

|                 |               Before |               After |
| --------------- | -------------------: | ------------------: |
| Markdown worker |  196 kB (63 kB gzip) | 171 kB (83 kB gzip) |
| Its KaTeX chunk | 445 kB (131 kB gzip) | 265 kB (77 kB gzip) |
| All JS and CSS  |             3,447 kB |            3,243 kB |
| First load      |             1,093 kB |            1,093 kB |

The worker is larger compressed: Words is base64 in the chunk, which gzip
packs less well than JavaScript.

Phone, navigation to first card painted, `bun run kit time` with CPU 4×
slower, 10 runs a pair: 152 and 154 ms before, 151 and 149 ms after. The
first card was never mostly Markdown; the worker's time is what changed: a
review's preloads, the card form's Preview, and editing.

## Limits

- Words closes a `$` formula at the first `$` of a `$$`: "costs $5, and
  **$$** is text" makes "5, and **" a formula, which remark did not. No card
  in the backup has this.
- Med keeps its own copy of Words in `apps/med/src/web/markdown/words/`
  until it moves to the package. A change to the patch is built for both.
