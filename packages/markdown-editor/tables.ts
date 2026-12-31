// A single quantity, a range, an uncertainty or a paired change (+142 / -31).
// Keep the source characters intact for search, copy and saved text offsets.
const quantity =
  /^(?:[<>≈≤≥~]\s*)?[+−±-]?\s*[$€£¥₹]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?|\.\d+)(?:e[+−-]?\d+)?(?:\s*(?:[%‰×°]|[a-zµμ°]{1,4}[²³]?|tokens?)(?:\/[a-z]+)?)?$/iu;
export function isQuantity(text: string) {
  if (text.length > 60) return false;
  if (quantity.test(text)) return true;
  const parts = text.split(/\s*(?:±|–|\/(?=\s*[+−-]?\d))\s*/u);
  return parts.length === 2 && parts.every((part) => quantity.test(part));
}

type Cell = Pick<HTMLTableCellElement, "textContent" | "localName">;
type Row = { cells: ArrayLike<Cell> };
type Measure = (value: string) => number;

// Prefer one short line or a balanced pair. A long header shouldn't take
// all the space away from the body just to save one wrap.
function headingWidth(text: string, measure: Measure) {
  if (!text) return 0;
  const width = measure(text);
  if (width <= 6) return width;
  let best = width;
  for (const space of text.matchAll(/ /g)) {
    const left = measure(text.slice(0, space.index));
    const right = measure(text.slice(space.index + 1));
    best = Math.min(best, Math.max(left, right));
    if (left >= right) break;
  }
  return best;
}

export function tableColumns(rows: ArrayLike<Row>, measure: Measure) {
  const first = rows[0];
  if (!first || !first.cells.length || first.cells.length > 64) return;
  const header = Array.from(first.cells).every((cell) => cell.localName === "th");
  const start = header ? 1 : 0;
  const count = Math.min(32, rows.length - start);
  // Read text from at most 32 evenly spaced rows, including both ends.
  const sample = Array.from(
    { length: count },
    (_, i) => rows[start + Math.round((i * (rows.length - start - 1)) / Math.max(1, count - 1))],
  );
  if (sample.some((row) => row.cells.length !== first.cells.length)) return;
  const text = (cell: Cell) => cell.textContent.slice(0, 160).trim().replace(/\s+/g, " ");
  const columns = Array.from(first.cells, (cell, index) => {
    const title = header ? text(cell) : "";
    const values = sample
      .map((row) => text(row.cells[index]))
      .filter((s) => s && !/^(?:[-–—]|n\/?a)$/i.test(s));
    const numeric = values.length > 0 && values.every(isQuantity);
    const widths = values.map(measure).sort((a, b) => a - b);
    const typical = widths[Math.floor(widths.length * 0.9)] ?? 0;
    const widest = widths.at(-1) ?? 0;
    // Leave long outliers to the native table algorithm. They're allowed to
    // wrap, but even an unsampled numeric value sets its column's minimum.
    const body = numeric ? widest : Math.min(24, typical + 2, widest);
    const width = Math.max(2, body, Math.min(16, headingWidth(title, measure)));
    return { numeric, width };
  });
  // Give adjacent, comparable measurements (p50 / p95 / p99) equal space.
  // A much wider column such as a paired change starts a new group.
  for (let i = 0; i < columns.length;) {
    const first = columns[i++];
    if (!first.numeric) continue;
    let end = i;
    let width = first.width;
    while (columns[end]?.numeric && Math.abs(first.width - columns[end].width) <= 2) {
      width = Math.max(width, columns[end].width);
      end++;
    }
    first.width = width;
    for (; i < end; i++) columns[i].width = width;
  }
  return columns;
}

// Measure text once, without reading any layout. The caller keeps the
// actual DOM cells for selections, links and editing at the source offset.
// CSS resolves these font-relative constraints at the current pane width.
export function fitTable(table: HTMLTableElement, wrapper: HTMLElement) {
  wrapper.classList.add("md-table-scroll");
  // Leave grouped headers, spans and nested layouts to the browser.
  if (table.querySelector("[colspan], [rowspan], table") || table.parentElement?.closest("table"))
    return;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return;
  context.font = "500 16px Inter, sans-serif";
  const columns = tableColumns(table.rows, (s) => context.measureText(s).width / 16);
  if (!columns) return;
  const ideal = columns.reduce(
    (sum, col, i) => sum + col.width + 1.6 + (!col.numeric && columns[i - 1]?.numeric ? 0.65 : 0),
    0,
  );
  wrapper.style.setProperty("--table-width", String(Math.ceil(ideal)));
  wrapper.style.setProperty("--columns", String(columns.length));
  // Snap near-full tables to the text measure rather than leaving tiny gaps or protrusions.
  wrapper.dataset.size = ideal < 40 ? "small" : ideal <= 50 ? "full" : "wide";
  if (columns.length >= 8) wrapper.dataset.dense = "";
  if (columns.length > 1 && columns[0].width <= 11 && !table.querySelector("img"))
    table.dataset.pin = "";

  const first = table.rows[0];
  for (const [index, col] of columns.entries()) {
    const cell = first.cells[index];
    const minimum = col.numeric ? 11 : index && columns.length >= 5 ? 12 : 8;
    cell.style.minWidth = "calc(" + Math.min(col.width, minimum) + "em + 2 * var(--pad))";
    if (!col.numeric) continue;
    cell.style.width = col.width + 1.6 + "em";
    for (const row of table.rows) row.cells[index]?.classList.add("quantity");
  }
  // A streaming renderer can reuse the DOM for a changed table. Remove only
  // our layout hints before fitting the next set of cells.
  return () => {
    delete table.dataset.pin;
    delete wrapper.dataset.size;
    delete wrapper.dataset.dense;
    wrapper.style.removeProperty("--columns");
    wrapper.style.removeProperty("--table-width");
    for (const [index, col] of columns.entries()) {
      const cell = first.cells[index];
      if (!cell) continue;
      cell.style.removeProperty("min-width");
      if (!col.numeric) continue;
      cell.style.removeProperty("width");
      for (const row of table.rows) row.cells[index]?.classList.remove("quantity");
    }
  };
}

// A live CodeMirror block has LF line endings. Compute just the clicked
// cell on demand, without decorating every preview cell or searching for
// its rendered text. The delimiter line has no corresponding DOM row.
export function cellOffset(source: string, row: number, column: number) {
  if (row < 0 || column < 0) return 0;
  let start = 0;
  for (let line = 0; line < (row ? row + 1 : 0); line++) {
    const newline = source.indexOf("\n", start);
    if (newline < 0) return 0;
    start = newline + 1;
  }
  const newline = source.indexOf("\n", start);
  const end = newline < 0 ? source.length : newline;
  let pos = start;
  while (pos < end && (source[pos] === " " || source[pos] === "\t")) pos++;
  if (source[pos] === "|") pos++;
  // Pairs of backslashes escape each other, so only an odd run quotes a pipe.
  while (column > 0 && pos < end) {
    const char = source[pos++];
    if (char === "\\") pos++;
    else if (char === "|") column--;
  }
  while (pos < end && (source[pos] === " " || source[pos] === "\t")) pos++;
  // Marked pads short rows with empty cells. A missing separator means
  // there is no cell to place the caret in. Open the row at its start so
  // typing never appends to the last value by accident.
  return column > 0 ? start : Math.min(end, pos);
}

export function tableEditOffset(source: string, target: Element) {
  const cell = target.closest<HTMLTableCellElement>("th,td");
  const row = cell?.closest("tr");
  return cell && row ? cellOffset(source, row.rowIndex, cell.cellIndex) : 0;
}
