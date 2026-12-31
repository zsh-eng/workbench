# @workbench/markdown-words

GitHub's Markdown as HTML, from Pierre Words: a Markdown renderer in
WebAssembly, built from source with our patch. The patch places the HTML in
the source, writes math as TeX for KaTeX, and can let only `$$` start inline
math ([provenance](upstream/PIERRE-WORDS.md)). The output becomes a hast tree
in the markup that remark-gfm and remark-rehype write, so an app's own steps
(links, images, code, KaTeX) run on it as they ran on remark's. The package
exports TypeScript source.

| Export        | What it is                                                                     |
| ------------- | ------------------------------------------------------------------------------ |
| `renderWords` | Words' HTML for a Markdown text. Raw HTML never renders.                       |
| `wordsRoot`   | That HTML as a hast root, with GitHub's markup for task lists and footnotes    |
| `parseWords`  | A piece of Words' HTML as hast nodes                                           |
| `rawHtml`     | With source lines on, takes out raw HTML, or keeps the images that it shows    |
| `isHtml`      | Whether a node is raw HTML that Words left as text in a `<template data-html>` |
| `htmlOf`      | That raw HTML's text                                                           |
| `decodeHtml`  | Text with the entities that Words writes decoded                               |

Spaced renders cards with it (`apps/spaced2/src/lib/markdown/render.ts`).
Med uses it in both its preview worker and V2. Med adds its wiki links,
source positions for comments and rules for dollar signs in chat in
`apps/med/src/web/markdown/words/tree.ts`. Its macOS archive includes the
shared upstream notices and patch.

### Formatting embedded HTML

For a source-aware preview, import `formatWords` from
`@workbench/markdown-words/format` and call it **before** `rawHtml`.
The optional entry keeps the HTML parser out of clients such as Spaced
that omit source lines. This is a synchronous tree transform in a worker
or browser. It never inserts a supplied HTML string into a live document.

```ts
import { rawHtml, renderWords, wordsRoot } from "@workbench/markdown-words";
import { formatWords } from "@workbench/markdown-words/format";

const root = wordsRoot(renderWords(markdown));
formatWords(root);
rawHtml(root, false);
```

- Inline pairs in one paragraph or cell support `kbd`, `sup`, `sub`, `code`,
  bold, italic, strikethrough and explicit line breaks. They keep their
  Markdown children. Code spans and fences stay literal.
- Each complete, standalone `p` or `table` block becomes a new tree of
  permitted elements. Tables keep captions, groups, alignment, header
  scope and bounded spans. Imported styles, links, scripts, event
  handlers, images and forms do not become active HTML.
- A pull request that already allows description images passes `true` to
  **both** steps. That preserves the existing image and caption fallback,
  including screenshot comparisons in tables. The app remains responsible
  for checking image URLs.
- This entry handles Markdown with embedded formatting. Use a document
  importer with its own sanitization and asset policy for full web pages.

`bun test` runs this package's tests. `scripts/build.ts` builds
`words-wasm.ts` from a clone of Words; see `upstream/PIERRE-WORDS.md`.
