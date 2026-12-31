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

`bun test` runs this package's tests. `scripts/build.ts` builds
`words-wasm.ts` from a clone of Words; see `upstream/PIERRE-WORDS.md`.
