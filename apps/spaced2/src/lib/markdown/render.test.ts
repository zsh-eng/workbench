import { expect, test } from "bun:test";
import { renderCardMarkdown } from "./render";

// Pierre Words gives the HTML that remark gave. Each expected string is
// remark's, from the pipeline that Words replaced (docs/CARD_MARKDOWN.md).
const base = "https://spaced.zsheng.app/review";
const html = async (text: string) => (await renderCardMarkdown(text, base)).html;

test("lists, quotes and task lists keep remark's HTML", async () => {
  expect(
    await html("1. Make ATP\n2. Start apoptosis\n\n> Most of the cell's ATP comes from here."),
  ).toBe(
    "<ol>\n<li>Make ATP</li>\n<li>Start apoptosis</li>\n</ol>\n<blockquote>\n<p>Most of the cell's ATP comes from here.</p>\n</blockquote>",
  );
  expect(await html("- [ ] open\n- [x] done\n  - [ ] nested")).toBe(
    '<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" disabled> open</li>\n<li class="task-list-item"><input type="checkbox" checked disabled> done\n<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" disabled> nested</li>\n</ul>\n</li>\n</ul>',
  );
});

test("tables scroll in the card, and links and images keep their rules", async () => {
  expect(await html("| Left | Right |\n|:--|--:|\n| a | b |")).toBe(
    '<div class="card-table"><table>\n<thead>\n<tr>\n<th align="left">Left</th>\n<th align="right">Right</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td align="left">a</td>\n<td align="right">b</td>\n</tr>\n</tbody>\n</table></div>',
  );
  expect(
    await html(
      "[rel](notes/a.md) [hash](#top) [mail](mailto:a@b.c) [JS](JaVaScRiPt:alert(1)) www.example.com",
    ),
  ).toBe(
    '<p><a>rel</a> <a href="#top">hash</a> <a href="mailto:a@b.c" target="_blank" rel="noopener noreferrer">mail</a> <a>JS</a> <a href="http://www.example.com" target="_blank" rel="noopener noreferrer">www.example.com</a></p>',
  );
  const card = await renderCardMarkdown(
    '![rel](images/a.png) ![data](data:image/png;base64,iVBORw0KGgo=) ![t](https://x.com/y.png "Title")',
    base,
  );
  expect(card.html).toBe(
    '<p><img alt="rel" data-cache-src="https://spaced.zsheng.app/images/a.png" decoding="async"> <img src="data:image/png;base64,iVBORw0KGgo=" alt="data" decoding="async"> <img alt="t" title="Title" data-cache-src="https://x.com/y.png" decoding="async"></p>',
  );
  expect(card.images).toEqual(["https://spaced.zsheng.app/images/a.png", "https://x.com/y.png"]);
});

test("raw HTML never renders, and entities decode", async () => {
  expect(
    await html(
      '<div>\nblock **html**\n</div>\n\nafter <span class="x">inline</span> <!-- comment --> end',
    ),
  ).toBe("<p>after inline  end</p>");
  expect(await html("&copy; &#x1F600; &amp; &lt;tag&gt; &unknown;")).toBe(
    "<p>© 😀 &#x26; &#x3C;tag> &#x26;unknown;</p>",
  );
});

test("maths is KaTeX; a price is text", async () => {
  const card = await renderCardMarkdown(
    "Let $x_1$ be in $$\\sum_i x_i$$.\n\n$$\nx = 1\n$$\n\n```math\n\\frac{1}{\\notacommand}\n```",
    base,
  );
  expect(card.math).toBe(true);
  expect(card.html.match(/<annotation[^>]*>([^<]*)</g)).toEqual([
    '<annotation encoding="application/x-tex">x_1<',
    '<annotation encoding="application/x-tex">\\sum_i x_i<',
    '<annotation encoding="application/x-tex">x = 1<',
    '<annotation encoding="application/x-tex">\\frac{1}{\\notacommand}<',
  ]);
  expect(card.html).toContain('<span class="katex-display">');
  // KaTeX shows what it could not parse in its error color.
  expect(card.html).toContain('style="color:#cc0000;"');
  // remark-math read "$5 and $" as a formula.
  const price = await renderCardMarkdown("Costs $5 and $10 here", base);
  expect(price).toEqual({
    html: "<p>Costs $5 and $10 here</p>",
    images: [],
    diagrams: [],
    math: false,
  });
});

test("footnotes keep GitHub's markup, numbered", async () => {
  const notes = await html("A[^long].\n\n[^long]: The note.");
  expect(notes).toContain(
    '<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref aria-describedby="footnote-label">1</a></sup>',
  );
  expect(notes).toContain(
    '<li id="user-content-fn-1">\n<p>The note. <a href="#user-content-fnref-1" data-footnote-backref="" aria-label="Back to reference 1" class="data-footnote-backref">↩</a></p>\n</li>',
  );
});

test("only a standalone cached image becomes a picture button", async () => {
  const image = "![orbit](orbit.png)";
  const alone = await html(image);
  expect(alone).toContain('class="card-image"');
  expect(alone).toContain('data-cache-src="https://spaced.zsheng.app/orbit.png"');
  for (const other of [
    `$x$ ${image}`,
    `${image} in orbit`,
    `[${image}](https://example.org)`,
    `- ${image}`,
  ]) {
    expect(await html(other)).not.toContain("<button");
  }
});
