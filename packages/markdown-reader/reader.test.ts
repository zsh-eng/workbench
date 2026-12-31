import { afterEach, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { toHtml } from "hast-util-to-html";
import { documentTokens, renderDocument } from "./document";
import { localTable } from "./local";
import { wordsTree } from "./words";

const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
afterEach(() => {
  if (previous) Object.defineProperty(globalThis, "document", previous);
  else Reflect.deleteProperty(globalThis, "document");
});
function fixture() {
  const { document } = parseHTML("<html><body></body></html>");
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  return document;
}

test("the same table reads alike in a reply, a note and a live block", () => {
  const document = fixture();
  const source = [
    "| Shortcut | Sample | Time |",
    "| --- | :---: | ---: |",
    "| <kbd>Esc</kbd> | **H**<sub>2</sub>O<br>x<sup>3</sup> | 15 ms |",
    "| `<kbd>` | a \\| b | 8 ms |",
  ].join("\n");
  // Only the constant fixture goes through this test decoder. Applications
  // supply their own sanitizer before a node enters a live page.
  function decode(html: string) {
    const holder = document.createElement("template");
    holder.innerHTML = html;
    return holder.content;
  }
  const reply = decode(toHtml(wordsTree(source, { smartDollars: true }))).querySelector("table")!;
  const note = renderDocument(source, "note", decode).querySelector("table")!;
  const preview = localTable(source, {
    text: (parent, text) => parent.append(text),
    link: () => {
      throw Error("unexpected link");
    },
  });
  for (const table of [reply, note, preview]) {
    expect(Array.from(table.querySelectorAll("td"), (el) => el.textContent)).toEqual([
      "Esc",
      "H2Ox3",
      "15 ms",
      "<kbd>",
      "a | b",
      "8 ms",
    ]);
    expect(
      Array.from(table.querySelectorAll("kbd,strong,sub,br,sup,code"), (el) => el.localName),
    ).toEqual(["kbd", "strong", "sub", "br", "sup", "code"]);
    const number = table.querySelector<HTMLTableCellElement>("tbody tr td:last-child")!;
    expect(number.getAttribute("align") ?? number.style.textAlign).toBe("right");
  }
});

test("article and Markdown previews both pass through the host's sanitizer", () => {
  const document = fixture();
  for (const kind of ["html", "article", "note"] as const) {
    let called = 0;
    const result = renderDocument("<script>example</script>", kind, (unsafe) => {
      called++;
      expect(unsafe).toContain("<script>");
      return document.createDocumentFragment();
    });
    expect(called).toBe(1);
    expect(result.childNodes.length).toBe(0);
  }
});

test("the article lexer exposes nested markup to validators", () => {
  const seen: string[] = [];
  documentTokens("Outer **[nested](https://example.org)** and `<em>`", (token) => {
    seen.push(token.type);
  });
  expect(seen).toContain("link");
  expect(seen).toContain("codespan");
  expect(seen).not.toContain("html");
});
