import { describe, expect, it } from "vite-plus/test";
import { catalog, pageInfo } from "../src/guides/catalog";
import { newNote } from "../src/vault/records";

describe("Guide folders", () => {
  it("orders the CLI example before unnumbered pages, with natural title and folder ordering", () => {
    const notes = [
      ["10/Z.md", "# Z"],
      ["2/A.md", "# A"],
      ["a.md", "# Step 10"],
      ["b.md", "# Step 2"],
      ["c.md", "---\norder: 20\ntitle: Snapshots\n---"],
      ["d.md", "---\norder: 10\n---\n# Start"],
      ["index.md", "---\norder: 30\n---\n# Home"],
    ].map(([path, text]) => newNote("Book/" + path, text, "me"));
    expect(catalog("Book", notes, (entry) => entry.text).map((p) => p.title)).toEqual([
      "Home",
      "Start",
      "Snapshots",
      "Step 2",
      "Step 10",
      "A",
      "Z",
    ]);
  });
  it("keeps the landing page first, sorts by order inside each section and limits nesting", () => {
    const files = [
      "Book/Beta/Z.md",
      "Book/index.md",
      "Book/Alpha/one.md",
      "Book/Alpha/deep/other.md",
      "Books/private.md",
      "Book/A.markdown",
      "Book/Beta/X.md",
      "Book/draft.txt",
      "Book/Trash.md",
    ].map((path, i) => newNote(path, "---\norder: " + i + "\n---\nBody", "me"));
    files.at(-1)!.deleted = true;
    expect(catalog("Book", files, (e) => e.text).map((p) => p.entry.path)).toEqual([
      "Book/index.md",
      "Book/A.markdown",
      "Book/Alpha/one.md",
      "Book/Beta/Z.md",
      "Book/Beta/X.md",
    ]);
  });
  it("reads YAML dates without a time zone shift, and leaves a mismatched heading alone", () => {
    const text = "---\ntitle: Guide\ncreated: 2026-01-01\nupdated: 2026-02-30\n---\n# Part one";
    const page = pageInfo("Book.md", text);
    expect(page).toMatchObject({ title: "Guide", created: "1 Jan 2026", updated: undefined });
    expect(text.slice(page.offset).trim()).toBe("# Part one");
  });
  it("drops only a duplicate heading and preserves incomplete YAML", () => {
    const text = "# Waves\n\nText";
    const page = pageInfo("Notes.md", text);
    expect(page.title).toBe("Waves");
    expect(text.slice(page.offset).trim()).toBe("Text");
    expect(pageInfo("Notes.md", "---\ntitle: x")).toMatchObject({ title: "Notes", offset: 0 });
  });
});
