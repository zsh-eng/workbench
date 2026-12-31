import { flushSync } from "react-dom";
import { afterEach, expect, test } from "vite-plus/test";
import { DocumentView } from "@/v2/primitives/markdown/DocumentView";
import { readPageSelection } from "@/v2/primitives/markdown/selection";
import { commentOnSelection, earlierPlaces } from "@/v2/behaviors/selection-comment";
import { tableMarkdown, tableHtml } from "@/web/markdown/copy";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { cleanUp, frame, mount } from "./session-fixture";

afterEach(cleanUp);

test("streamed tables keep selection and the scroll box while a column changes type", () => {
  const root = frame({ width: "316px" });
  const start = [
    "| Service | P95 | Calls | Region | Observation |",
    "| --- | --- | :--- | --- | --- |",
    "| Gateway | 35 ms | 4,819 | Singapore | Baseline before the first rollout |",
    "| Worker | 12 ms | 2,021 | Tokyo | Additional request latency |",
  ].join("\n");
  const draw = (markdown: string) =>
    flushSync(() => {
      root.render(<MarkdownSurface markdown={markdown} kind="reply" streaming />);
    });
  draw(start);
  const grid = mount!.querySelector("table")!;
  const row = grid.tBodies[0]!.rows[0]!;
  const wrap = grid.parentElement!;
  const p95 = row.cells[1]!;
  const selection = document.getSelection()!;
  const region = row.cells[3]!.firstChild!;
  selection.setBaseAndExtent(region, 0, region, 9);
  wrap.scrollLeft = 64;
  expect(wrap.scrollLeft).toBeGreaterThan(0);
  expect(getComputedStyle(p95).textAlign).toBe("right");
  expect(getComputedStyle(row.cells[2]!).textAlign).toBe("left");
  draw(start + "\n| Proxy | unknown | 128 | Toronto | First run |");
  expect(mount!.querySelector("table")).toBe(grid);
  expect(wrap.scrollLeft).toBe(64);
  expect(selection.toString()).toBe("Singapore");
  expect(getComputedStyle(p95).textAlign).toBe("left");
  expect(getComputedStyle(p95).whiteSpace).not.toBe("nowrap");
  draw(start + "\n| Proxy | 42 ms | 128 | Toronto | First run |");
  expect(getComputedStyle(p95).textAlign).toBe("right");
  expect(selection.toString()).toBe("Singapore");
});

test("a table in a list keeps its links and stays inside the list", () => {
  const root = frame({ width: "280px" });
  const markdown = [
    "- Measurements",
    "",
    "  | Page | Count | Time | Size | Reference |",
    "  | --- | --- | --- | --- | --- |",
    "  | [Guide](https://example.com) | 3,121 | 42 ms | 1.1 MiB | Original reading |",
  ].join("\n");
  flushSync(() => root.render(<MarkdownSurface markdown={markdown} kind="reply" wideTables />));
  const table = mount!.querySelector("li table")!;
  expect(table.querySelector("a")?.textContent).toBe("Guide");
  expect(mount!.scrollWidth).toBeLessThanOrEqual(mount!.clientWidth + 1);
  expect(table.parentElement!.scrollWidth).toBeGreaterThan(table.parentElement!.clientWidth);
});

test("a selection and its saved comment agree on the exact cell after a hard break", () => {
  const root = frame({ width: "530px", height: "440px" });
  const markdown = "<table><tr><td>A<br>B</td><td>AB</td><td>A B</td></tr></table>";
  const draw = (source: string) => flushSync(() => root.render(<DocumentView markdown={source} />));
  draw(markdown);
  const makeMark = (index: number) => {
    const cell = mount!.querySelectorAll("td")[index]!;
    const selected = document.createRange();
    selected.selectNodeContents(cell);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(selected);
    const place = readPageSelection()!;
    const edit = commentOnSelection(
      markdown,
      { ...place, earlier: earlierPlaces(place.before, place.words) },
      { author: "Reviewer", at: "9:10", body: "Compare these." },
    );
    selection.removeAllRanges();
    if (!edit.ok) throw Error(edit.reason);
    return edit.markdown;
  };
  for (const index of [1, 2, 0]) {
    draw(makeMark(index));
    expect(mount!.querySelector("mark[data-comment]")!.closest("td")).toBe(
      mount!.querySelectorAll("td")[index],
    );
    draw(markdown);
  }
});

test("table paste preserves merged spreadsheet headings and includes only clean rich cells", () => {
  const root = frame({ width: "320px" });
  const markdown = [
    '<table class="custom" style="display:none"><caption>Client &amp; server</caption>',
    '<thead><tr><th rowspan="0">Host</th><th colspan="2">Time</th></tr>',
    "<tr><th>P50</th><th>P95</th></tr></thead>",
    "<tbody><tr><td>East<br>Asia</td><td>10</td><td><b>14</b></td></tr>",
    '<tr><td colspan="2">West</td><td onclick="x()">22<script>x()</script></td></tr></tbody></table>',
  ].join("\n");
  flushSync(() => root.render(<MarkdownSurface markdown={markdown} kind="reply" wideTables />));
  const table = mount!.querySelector("table")!;
  expect(tableMarkdown(markdown, table)).toBe(
    "Host\tTime\t\n\tP50\tP95\nEast Asia\t10\t14\nWest\t\t22",
  );
  const rich = tableHtml(table);
  expect(rich).toContain('<th rowspan="0">Host</th>');
  expect(rich).toContain("<td><strong>14</strong></td>");
  expect(rich).not.toMatch(/data-|class=|onclick|style=|<script/);
  expect(table.querySelector("br")).not.toBeNull();
});

test("an implicit row group preserves spanning headers on screen and in pasted cells", () => {
  const root = frame({ width: "375px" });
  const source =
    '<table><tr><th rowspan="2">Host</th><th colspan="2">Time</th></tr><tr><th>P50</th><th>P95</th></tr><tr><td>East</td><td>5</td><td>7</td></tr></table>';
  flushSync(() => root.render(<MarkdownSurface markdown={source} />));
  const grid = mount!.querySelector("table")!;
  expect(grid.rows[1]!.cells[0]!.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    grid.rows[0]!.cells[0]!.getBoundingClientRect().right - 1,
  );
  expect(tableMarkdown(source, grid)).toBe("Host\tTime\t\n\tP50\tP95\nEast\t5\t7");
  const html = '<table style="color:red"><tr><td>A | B<br>\n- West</td></tr></table>';
  flushSync(() => root.render(<MarkdownSurface markdown={html} />));
  const table = mount!.querySelector("table")!;
  table.dataset.sourceLine = "1";
  table.dataset.sourceEnd = "2";
  expect(tableMarkdown(html, table)).toBe("A | B - West");
});

test("only bare horizontal keys in the focused scroll area move the table", async () => {
  const root = frame({ width: "268px" });
  const source = [
    "| Service | Region | Samples | P50 | P95 | P99 | Change | Description |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    "| [Gateway](https://example.org) | Singapore | 481,039 | 12 ms | 35 ms | 57 ms | +21 / −3 | A steady baseline |",
  ].join("\n");
  flushSync(() => root.render(<MarkdownSurface markdown={source} />));
  const box = mount!.querySelector("table")!.parentElement!;
  await expect.poll(() => box.tabIndex).toBe(0);
  const key = (el: HTMLElement, name: string, options: KeyboardEventInit = {}) => {
    el.focus();
    return el.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name, ...options }),
    );
  };
  expect(key(box, "ArrowRight")).toBe(false);
  const position = box.scrollLeft;
  expect(position).toBeGreaterThan(0);
  expect(key(box, "ArrowLeft", { shiftKey: true })).toBe(true);
  expect(key(box, "ArrowRight", { metaKey: true })).toBe(true);
  expect(key(box, "ArrowDown")).toBe(true);
  expect(key(box.querySelector("a")!, "ArrowLeft")).toBe(true);
  expect(box.scrollLeft).toBe(position);
  expect(key(box, "ArrowLeft")).toBe(false);
  expect(box.scrollLeft).toBe(0);
});

test("reply marks keep the shared reading metrics and leave code alone", () => {
  const root = frame({ width: "340px" });
  const markdown = "Use <kbd>Esc</kbd> for H<sub>2</sub>O and x<sup>3</sup>. `<kbd>raw</kbd>`";
  flushSync(() => root.render(<MarkdownSurface markdown={markdown} kind="reply" />));
  const key = mount!.querySelector("kbd")!;
  expect(mount!.querySelectorAll("kbd")).toHaveLength(1);
  expect(getComputedStyle(key).borderBottomWidth).toBe("2px");
  expect(getComputedStyle(key).borderRadius).toBe("5px");
  expect(getComputedStyle(mount!.querySelector("sup")!).lineHeight).toBe("0px");
  expect(getComputedStyle(mount!.querySelector("sub")!).lineHeight).toBe("0px");
});
