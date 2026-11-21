import { expect, test } from "bun:test";
import { toHtml } from "hast-util-to-html";
import {
  decodeHtml,
  htmlOf,
  isHtml,
  rawHtml,
  renderWords,
  wordsRoot,
} from "./index";

const html = (markdown: string, options?: Parameters<typeof renderWords>[1]) =>
  toHtml(wordsRoot(renderWords(markdown, options)));

test("GitHub's Markdown, in the markup that remark-gfm writes", () => {
  expect(html("- [ ] open\n- [x] done", { sourceLines: false })).toBe(
    '<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" disabled> open</li>\n<li class="task-list-item"><input type="checkbox" checked disabled> done</li>\n</ul>',
  );
  const notes = html("A[^x].\n\n[^x]: The note.", { sourceLines: false });
  expect(notes).toContain(
    '<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref aria-describedby="footnote-label">1</a></sup>',
  );
  expect(notes).toContain(
    '<h2 class="sr-only" id="footnote-label">Footnotes</h2>',
  );
});

test("math is TeX for KaTeX; a single dollar starts it only when asked", () => {
  expect(
    html("$x$ and $$y$$", { singleDollarMath: true, sourceLines: false }),
  ).toBe(
    '<p><code class="language-math math-inline">x</code> and <code class="language-math math-inline">y</code></p>',
  );
  expect(
    html("Costs $5 and $10", { singleDollarMath: true, sourceLines: false }),
  ).toBe("<p>Costs $5 and $10</p>");
  expect(html("$HOME and $$y$$", { sourceLines: false })).toBe(
    '<p>$HOME and <code class="language-math math-inline">y</code></p>',
  );
  expect(html("$$\nx = 1\n$$", { sourceLines: false })).toBe(
    '<pre><code class="language-math math-display">x = 1</code></pre>',
  );
});

test("raw HTML never renders", () => {
  const source =
    "<div>\nblock\n</div>\n\nText <b>bold</b> <script>alert(1)</script>";
  // Without source lines, Words leaves it out, as remark-rehype does.
  expect(html(source, { sourceLines: false })).toBe(
    "<p>Text bold alert(1)</p>",
  );
  // With them, it is text in a <template data-html>, which rawHtml takes out.
  const tree = wordsRoot(renderWords(source));
  const [block] = tree.children;
  expect(block?.type === "element" && isHtml(block) && htmlOf(block)).toBe(
    "<div>\nblock\n</div>",
  );
  rawHtml(tree, false);
  expect(toHtml(tree)).toBe("<p>Text bold alert(1)</p>");
});

test("source lines place each top-level block", () => {
  const tree = wordsRoot(renderWords("# Title\n\nOne\ntwo\n\n```js\nx\n```"));
  expect(
    tree.children.map(
      (node) =>
        node.position && [node.position.start.line, node.position.end.line],
    ),
  ).toEqual([
    [1, 1],
    [3, 4],
    [6, 8],
  ]);
});

test("entities decode", () => {
  expect(decodeHtml("&amp;&lt;&gt;&quot;&#39;&#x1F600;")).toBe("&<>\"'😀");
  expect(html("&copy; &nbsp;x", { sourceLines: false })).toBe("<p>©  x</p>");
});
