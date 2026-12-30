import { memo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, Columns3, Star } from "lucide-react";
import { Menu } from "./ui";
import { routeTo, primary, type Index } from "./context";
import { type Paper, type Edition } from "./model";
import { formatOf, type Direction, type Field } from "./ordering";
import "./table.css";

const columns = [
  ["title", "Title"],
  ["author", "Author"],
  ["year", "Year"],
  ["format", "Format"],
  ["marks", "Marks"],
  ["notes", "Notes"],
  ["added", "Added"],
  ["last", "Opened"],
] as const;
type Column = (typeof columns)[number][0];
type Visible = readonly Column[];
const standard: Visible = ["title", "author", "year", "marks", "notes", "added"];
export function useColumns(recent: boolean) {
  const name = recent ? "papers:recent-columns" : "papers:columns";
  const [visible, set] = useState<Visible>(() => {
    const saved = localStorage.getItem(name)?.split(",");
    if (!saved?.includes("title"))
      return recent ? [...standard.filter((c) => c !== "added"), "last"] : standard;
    return columns.map(([key]) => key).filter((k) => saved.includes(k));
  });
  const toggle = (key: Column) => {
    const next = visible.includes(key) ? visible.filter((x) => x !== key) : [...visible, key];
    localStorage.setItem(name, next.join(","));
    set(next);
  };
  return {
    visible,
    menu: (
      <Menu label="Columns" trigger={<Columns3 />} keepOpen>
        {columns.slice(1).map(([key, label]) => (
          <button
            key={key}
            role="menuitemcheckbox"
            aria-checked={visible.includes(key)}
            onClick={() => toggle(key)}
          >
            {label} {visible.includes(key) && <Check className="end" />}
          </button>
        ))}
      </Menu>
    ),
  };
}
const date = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});
type RowProps = {
  paper: Paper;
  edition?: Edition;
  visible: Visible;
  last: number;
  marks: number;
  notes: number;
  action: (paper: Paper) => ReactNode;
};
const Row = memo(function Row({
  paper: p,
  edition,
  visible,
  last,
  marks,
  notes,
  action,
}: RowProps) {
  const author = p.authors[0];
  return (
    <tr className="paper-item">
      <td className="col-title">
        <a
          className="paper-link"
          href={routeTo(p.id)}
          aria-label={"Open " + p.title}
          title={p.title}
        >
          {p.starred && <Star fill="currentColor" aria-label="Starred" />}
          <span className="list-title">{p.title}</span>
        </a>
      </td>
      {visible.includes("author") && (
        <td className="col-author" title={p.authors.join(", ")}>
          {author}
          {p.authors.length > 1 && <span className="more-authors"> +{p.authors.length - 1}</span>}
        </td>
      )}
      {visible.includes("year") && <td className="col-year">{p.year}</td>}
      {visible.includes("format") && <td className="col-format">{formatOf(edition, notes)}</td>}
      {visible.includes("marks") && <td className="col-marks">{marks || ""}</td>}
      {visible.includes("notes") && <td className="col-notes">{notes || ""}</td>}
      {visible.includes("added") && (
        <td className="col-added">{p.createdAt ? date.format(p.createdAt) : ""}</td>
      )}
      {visible.includes("last") && <td className="col-last">{last ? date.format(last) : ""}</td>}
      <td className="col-action">{action(p)}</td>
    </tr>
  );
});
type TableProps = Pick<RowProps, "visible" | "action"> & {
  papers: Paper[];
  ix: Index;
  visits: Map<string, number>;
  field: Field;
  direction: Direction;
  onSort: (field: Field) => void;
};
export function PaperTable({
  papers,
  ix,
  visits,
  visible,
  field,
  direction,
  onSort,
  action,
}: TableProps) {
  const Arrow = direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <table className="list" aria-label="Papers" data-cols={visible.length}>
      <thead>
        <tr>
          {columns.map(
            ([key, label]) =>
              visible.includes(key) && (
                <th
                  scope="col"
                  key={key}
                  className={"col-" + key}
                  aria-sort={
                    field === key ? (direction === "asc" ? "ascending" : "descending") : undefined
                  }
                >
                  <button onClick={() => onSort(key)} title={"Sort by " + label.toLowerCase()}>
                    {label} {field === key && <Arrow aria-hidden="true" />}
                  </button>
                </th>
              ),
          )}
          <th className="col-action" scope="col" aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {papers.map((p) => (
          <Row
            key={p.id}
            paper={p}
            edition={primary(ix.editions.get(p.id))}
            visible={visible}
            action={action}
            marks={ix.marks.get(p.id)?.length ?? 0}
            notes={ix.notes.get(p.id)?.length ?? 0}
            last={Math.max(ix.positions.get(p.id)?.updatedAt ?? 0, visits.get(p.id) ?? 0)}
          />
        ))}
      </tbody>
    </table>
  );
}
