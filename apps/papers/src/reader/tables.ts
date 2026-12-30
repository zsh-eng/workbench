import { fitTable } from "@workbench/markdown-editor/tables";
import "@workbench/markdown-editor/tables.css";
import "./tables.css";

export function prepareTable(table: HTMLTableElement) {
  const wrapper = table.ownerDocument.createElement("div");
  wrapper.className = "table-scroll";
  table.before(wrapper);
  wrapper.append(table);
  fitTable(table, wrapper);
}
