import { flushSync } from "react-dom";
import { afterEach, expect, test } from "vite-plus/test";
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
