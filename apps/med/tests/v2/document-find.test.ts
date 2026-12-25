import { describe, expect, it } from "vite-plus/test";
import { diffsOfPatch } from "@/v2/behaviors/diff-lines";
import {
  aimAt,
  contentsMatches,
  countIn,
  diffMatches,
  fileKey,
  findPattern,
  findPlaces,
  firstMatchFrom,
  indexOfAim,
  matchAt,
  stepMatch,
} from "@/v2/behaviors/document-find";
import { pageOf } from "@/v2/behaviors/document-page";
import { parseMarkdown } from "@/v2/behaviors/markdown";
import { SAMPLE_REVIEW_FILE, SAMPLE_REVIEW_PATCH } from "@/v2/design/review-fixture";

const PATCH = `diff --git a/src/store.ts b/src/store.ts
index 1111111..2222222 100644
--- a/src/store.ts
+++ b/src/store.ts
@@ -10,6 +10,7 @@ export class Store {
   async save(thread: Thread) {
-    const all = await this.readAll();
-    await writeFile(this.path, JSON.stringify(all));
+    const file = join(this.dir, name(thread));
+    await writeFile(draft, JSON.stringify(thread));
+    await rename(draft, file); // rename is one step
   }
 }
@@ -40,3 +41,3 @@ export class Store {
   async load(id: string) {
-    return (await this.readAll())[id];
+    return read(join(this.dir, id));
   }
`;

const pattern = (query: string, options = {}) => {
  const found = findPattern(query, options);
  if (!(found instanceof RegExp)) throw new Error("no pattern");
  return found;
};

describe("find in a page", () => {
  it("makes the pattern of a query as classic does", () => {
    expect(findPattern("")).toBeNull();
    expect(countIn("a.b a-b A.B", pattern("a.b"))).toBe(2);
    expect(countIn("a.b a-b A.B", pattern("a.b", { matchCase: true }))).toBe(1);
    expect(countIn("a.b a-b A.B", pattern("a.b", { regex: true }))).toBe(3);
    expect(countIn("rename renamed pre-rename", pattern("rename", { wholeWord: true }))).toBe(2);
    expect(findPattern("(", { regex: true })).toEqual({ error: "Not a valid pattern" });
    // A pattern that matches no characters finds nothing.
    expect(countIn("abc", pattern("x*", { regex: true }))).toBe(0);
  });

  it("reads a pattern that only the old rules take, and says when none do", () => {
    // With the Unicode rules, `\\-` and a lone `{` are errors.
    expect(countIn("foo-bar a{", pattern("foo\\-bar", { regex: true }))).toBe(1);
    expect(countIn("foo-bar a{", pattern("a{", { regex: true }))).toBe(1);
    expect(countIn("a{b a{", pattern("a{", { regex: true, wholeWord: true }))).toBe(1);
    expect(findPattern("(", { regex: true })).toEqual({ error: "Not a valid pattern" });
  });

  it("finds the lines of a diff in the order that the diff shows them", () => {
    const file = diffsOfPatch(PATCH).get("src/store.ts")!;
    expect(diffMatches(file, pattern("rename"))).toEqual([{ side: "new", line: 13, count: 2 }]);
    expect(diffMatches(file, pattern("readAll"))).toEqual([
      { side: "old", line: 11, count: 1 },
      { side: "old", line: 41, count: 1 },
    ]);
    // Unchanged lines have the numbers of the file after the change.
    expect(diffMatches(file, pattern("async"))).toEqual([
      { side: "new", line: 10, count: 1 },
      { side: "new", line: 41, count: 1 },
    ]);
    // Removed lines come before the lines that took their place.
    expect(
      diffMatches(file, pattern("writeFile")).map(({ side, line }) => `${side}:${line}`),
    ).toEqual(["old:12", "new:12"]);
    expect(diffMatches(file, pattern("no such words"))).toEqual([]);
  });

  it("steps around the ends", () => {
    expect(stepMatch(0, 3, 1)).toBe(1);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(5, 0, 1)).toBe(0);
  });

  describe("in a review file", () => {
    const page = pageOf(parseMarkdown(SAMPLE_REVIEW_FILE, { comments: true, fields: true }), {
      review: true,
    });
    const diffs = diffsOfPatch(SAMPLE_REVIEW_PATCH);
    const row = (text: string) => page.rows.findIndex((given) => given.diff?.includes(text));
    const store = row("src/host/thread-store.ts");
    // The prose's counts come from the page as it is drawn: here, one row has two.
    const prose = page.rows.map((_, at) => (at === store - 1 ? 2 : 0));
    const places = findPlaces(page, diffs, prose, pattern("rename"));

    it("has the places in the order of the page: prose, a file's lines, then its threads", () => {
      const order = places.map((place) =>
        place.kind === "code"
          ? `${place.path}:${place.line}`
          : place.kind === "thread"
            ? place.id
            : `prose ${place.row}`,
      );
      expect(order[0]).toBe(`prose ${store - 1}`);
      const line = order.indexOf("src/host/thread-store.ts:45");
      expect(line).toBeGreaterThan(0);
      // The thread on line 45 quotes the line and says the word once more.
      expect(order.indexOf("c1")).toBeGreaterThan(line);
      expect(places.find((place) => place.kind === "thread" && place.id === "c1")!.count).toBe(2);
      // A file that is not drawn, and a closed one, are found too.
      expect(
        findPlaces(page, diffs, [], pattern("thread-0600")).map((place) =>
          place.kind === "code" ? place.path : place.kind,
        ),
      ).toEqual(["data/thread-ids.txt"]);
    });

    it("finds the match at an index, and the first one from a row", () => {
      const total = places.reduce((sum, place) => sum + place.count, 0);
      expect(matchAt(places, 0)).toEqual({ place: places[0], nth: 0 });
      expect(matchAt(places, 1)).toEqual({ place: places[0], nth: 1 });
      expect(matchAt(places, 2)).toEqual({ place: places[1], nth: 0 });
      expect(matchAt(places, total)).toBeUndefined();
      expect(firstMatchFrom(places, 0)).toBe(0);
      expect(firstMatchFrom(places, store)).toBe(2);
      // No match from there on: the first one of the page.
      expect(firstMatchFrom(places, page.rows.length + 1)).toBe(0);
    });

    it("keeps the reader's match when the text before it gets more matches", () => {
      const last = places.reduce((sum, place) => sum + place.count, 0) - 1;
      for (const index of [0, 1, 2, last]) {
        const aim = aimAt(places, index)!;
        expect(indexOfAim(places, aim)).toBe(index);
        // Two more matches in a place before all: the same match is two later.
        const more = [{ kind: "thread" as const, row: 0, id: "new", count: 2 }, ...places];
        expect(indexOfAim(more, aim)).toBe(index + 2);
      }
      expect(aimAt(places, last + 1)).toBeUndefined();
      // The match's line has the words no more, or less often: the match is gone.
      const code = places.findIndex((place) => place.kind === "code");
      const before = places.slice(0, code).reduce((sum, place) => sum + place.count, 0);
      const aim = aimAt(places, before)!;
      expect(aim.kind).toBe("code");
      expect(indexOfAim(places.toSpliced(code, 1), aim)).toBeUndefined();
      expect(indexOfAim(places, { ...aim, nth: 99 })).toBeUndefined();
    });

    it("counts the matches of each section and each file of the contents list", () => {
      const { headings, files } = contentsMatches(page, places);
      const section = page.outline.find((item) =>
        item.files.some((file) => file.path === "src/host/thread-store.ts"),
      )!;
      const inSection = places
        .filter((place) => place.row >= store - 1 && place.row <= store)
        .reduce((sum, place) => sum + place.count, 0);
      expect(headings.get(section.heading.id)).toBe(inSection);
      const inFile = places
        .filter((place) => place.kind === "code" && place.path === "src/host/thread-store.ts")
        .reduce((sum, place) => sum + place.count, 0);
      expect(inFile).toBeGreaterThan(0);
      expect(files.get(fileKey(store, "src/host/thread-store.ts"))).toBe(inFile);
      expect(contentsMatches(page, []).headings.size).toBe(0);
    });
  });
});
