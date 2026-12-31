import { expect, it } from "vite-plus/test";
import { cellOffset, isQuantity, tableColumns } from "@workbench/markdown-editor/tables";

const row = (values: string[], localName = "td") => ({
  cells: values.map((textContent) => ({ localName, textContent })),
});
const measure = (s: string) => s.length / 2;

it("recognizes paired changes, scientific notation and measurements without consuming prose", () => {
  for (const value of [
    "1.0 ms",
    "−12.9%",
    "−1.4e−9",
    "75 MiB/s",
    "12 ± 0.3 μs",
    "+1,152 / -31",
    "$4,900",
    "±1.4",
    "1–2",
  ]) {
    expect(isQuantity(value), value).toBe(true);
  }
  for (const value of [
    "",
    "Item 19",
    "Stage-2",
    "12 trials completed",
    "p99",
    "2 / A",
    "1.2.3-alpha",
    "1.2.3",
  ]) {
    expect(isQuantity(value), value).toBe(false);
  }
});

it("balances a long heading, keeps sibling numeric widths even and ignores missing values", () => {
  const columns = tableColumns(
    [
      row(["Service", "p50", "p99", "Uncached origin requests per month"], "th"),
      row(["Relay", "1 ms", "19 ms", "1,200"]),
      row(["Worker", "—", "83.1 ms", "920"]),
    ],
    measure,
  )!;
  expect(columns.map((c) => c.numeric)).toEqual([false, true, true, true]);
  expect(columns[1].width).toEqual(columns[2].width);
  expect(columns[3].width).toBeLessThan(measure("Uncached origin requests per month"));
  expect(columns[3].width).toBeGreaterThanOrEqual(measure("Uncached origin"));
});

it("bounds the sample and includes the first and last body rows", () => {
  const rows = Array.from({ length: 5000 }, () => row(["13.0 ms"]));
  rows[0] = row(["200.00 ms"]);
  rows[4999] = row(["not measured"]);
  const measured: string[] = [];
  const columns = tableColumns(rows, (value) => {
    measured.push(value);
    return measure(value);
  });
  expect(measured).toHaveLength(32);
  expect(measured[0]).toBe("200.00 ms");
  expect(measured.at(-1)).toBe("not measured");
  expect(columns?.[0].numeric).toBe(false);
  expect(tableColumns([row(["A", "B"]), row(["C"])], measure)).toBeUndefined();
  expect(tableColumns([], measure)).toBeUndefined();
});

it("uses the selected source column, even with escaped pipes and partial rows", () => {
  const source = [
    "  First | Second | Third",
    " --- | --- | ---",
    "| 🌊 \\| west | 5 ms | 5 ms |",
    "  first \\\\|  second | last",
    "short | row",
  ].join("\n");
  expect(cellOffset(source, 0, 0)).toBe(2);
  expect(cellOffset(source, 0, 2)).toBe(source.indexOf("Third"));
  expect(cellOffset(source, 1, 2)).toBe(source.lastIndexOf("5 ms"));
  expect(cellOffset(source, 2, 1)).toBe(source.indexOf("second"));
  expect(cellOffset(source, 3, 2)).toBe(source.indexOf("short"));
  expect(cellOffset(source + " | ", 3, 2)).toBe(source.length + 3);
  expect(cellOffset(source.replace("short | row", "a || b"), 3, 1)).toBe(
    source.indexOf("short") + 3,
  );
  expect(cellOffset(source, 4, 0)).toBe(0);
});
