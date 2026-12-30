import { expect, it } from "vite-plus/test";
import { flatten, matchName, tree } from "../src/shell/tree";
import { newNote } from "../src/vault/records";

it("numbers siblings independently from expanded children, sorting folders before files", () => {
  const root = tree(
    ["Café/Zéro.md", "Café/Name 10.md", "Café/Name 2.md", "Delta.md", "Alpha/Box/Note.md"].map(
      (name) => newNote(name, "", "test", 1),
    ),
  );
  const closed = flatten(root, []);
  expect(closed.map((r) => [r.name, r.position, r.siblings])).toEqual([
    ["Alpha", 1, 3],
    ["Café", 2, 3],
    ["Delta", 3, 3],
  ]);
  const rows = flatten(root, ["Café", "Alpha", "Alpha/Box"]);
  expect(rows.map((r) => [r.name, r.depth, r.position, r.siblings])).toEqual([
    ["Alpha", 0, 1, 3],
    ["Box", 1, 1, 1],
    ["Note", 2, 1, 1],
    ["Café", 0, 2, 3],
    ["Name 2", 1, 1, 3],
    ["Name 10", 1, 2, 3],
    ["Zéro", 1, 3, 3],
    ["Delta", 0, 3, 3],
  ]);
  expect(matchName(closed, 1, "zero", false)).toBe(-1);
  expect(matchName(rows, 3, "ZERO", false)).toBe(6);
  expect(matchName(rows, 6, "cafe", false)).toBe(3);
  expect(matchName(rows, 4, "n", false)).toBe(5);
  expect(matchName(rows, 4, "name 2", true)).toBe(4);
  expect(matchName([], 0, "n", false)).toBe(-1);
});
