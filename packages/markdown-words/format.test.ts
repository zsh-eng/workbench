import { expect, test } from "bun:test";
import { toHtml } from "hast-util-to-html";
import { rawHtml, renderWords, wordsRoot } from "./index";
import { formatWords } from "./format";

function read(markdown: string) {
  const tree = wordsRoot(renderWords(markdown));
  formatWords(tree);
  rawHtml(tree, false);
  return tree;
}

test("inline HTML keeps the original Markdown children, including links and escapes", () => {
  const root = read(
    "Press <kbd>Esc</kbd> for <i>**more** [help](https://example.org)</i>.<br>H<sub>2</sub>O + x<sup>2</sup>",
  );
  expect(toHtml(root)).toBe(
    '<p>Press <kbd>Esc</kbd> for <em><strong>more</strong> <a href="https://example.org">help</a></em>.<br>H<sub>2</sub>O + x<sup>2</sup></p>',
  );
  expect(toHtml(read("Hot<br/>cold and `<br>`"))).toBe(
    "<p>Hot<br>cold and <code>&#x3C;br></code></p>",
  );
  expect(toHtml(read("| Place | Stage |\n| --- | --- |\n| A<br />B | <kbd>K</kbd> |"))).toContain(
    "<td>A<br>B</td>",
  );
});

test("a complete HTML table retains its heading groups, marks and source lines without importing attributes", () => {
  const markdown = [
    "Before.",
    "",
    '<table style="color:red" data-injected="yes">',
    "<caption>Cost &amp; latency</caption>",
    '<thead><tr><th rowspan="2">Route</th><th colspan="2" scope="colgroup">Time</th></tr>',
    "<tr><th>Cold</th><th>Warm</th></tr></thead>",
    '<tbody><tr><th scope="row">A</th><td align="right" onclick="injected()"><b>30</b><br>ms</td>',
    '<td><style>injected</style><script>injected()</script><a href="/injected">12</a><input><img src="/injected"></td></tr></tbody>',
    '<tfoot><tr><td colspan="9999" scope="injected">One route</td></tr></tfoot>',
    "</table>",
    "",
    "After.",
  ].join("\n");
  const tree = read(markdown);
  expect(tree.children.map((n) => [n.position?.start.line, n.position?.end.line])).toEqual([
    [1, 1],
    [3, 10],
    [12, 12],
  ]);
  expect(toHtml(tree)).toBe(
    '<p>Before.</p><table><caption>Cost &#x26; latency</caption><thead><tr><th rowspan="2">Route</th><th scope="colgroup" colspan="2">Time</th></tr><tr><th>Cold</th><th>Warm</th></tr></thead><tbody><tr><th scope="row">A</th><td align="right"><strong>30</strong><br>ms</td><td>12</td></tr></tbody><tfoot><tr><td>One route</td></tr></tfoot></table><p>After.</p>',
  );
});

test("incomplete markup never captures the rest of a streamed answer or activates code", () => {
  expect(toHtml(read("Hi <kbd>Esc\n\nNext."))).toBe("<p>Hi Esc</p><p>Next.</p>");
  expect(toHtml(read("Hi <b style='color:red'>plain</b>"))).toBe("<p>Hi plain</p>");
  const bare = "<table><tr><th>Site</th></tr><tr><td>B</td></tr>";
  expect(toHtml(read(bare))).toBe("");
  expect(toHtml(read(bare + "</table>"))).toBe(
    "<table><thead><tr><th>Site</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>",
  );
  expect(toHtml(read("```html\n" + bare + "</table>\n```"))).not.toContain("<table>");
});

test("standalone paragraphs keep text and marks, and drop fetchable elements, attributes and unknown subtrees", () => {
  const input =
    '<p onclick="x()" class="a">Water H<sub>2</sub>O<br>Press <kbd>Esc</kbd> &amp; <span>return</span><style>hidden</style><img src="https://example.org/t.png"><iframe src="ignored">hidden</iframe></p>';
  expect(toHtml(read(input))).toBe(
    "<p>Water H<sub>2</sub>O<br>Press <kbd>Esc</kbd> &#x26; return</p>",
  );
  expect(toHtml(read("`<kbd>Esc</kbd>`"))).not.toContain("<kbd>");
  expect(
    toHtml(
      read(
        '<table><tr><td><form><input name="hidden">hidden</form><svg onload="x()"><text>hidden</text></svg>Tea</td></tr></table>',
      ),
    ),
  ).toBe("<table><tbody><tr><td>Tea</td></tr></tbody></table>");
  expect(
    toHtml(read("<p>" + "<b>".repeat(60) + "deep" + "</b>".repeat(60) + " visible</p>")),
  ).toContain(" visible</p>");
});
