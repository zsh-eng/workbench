import { expect, test } from "bun:test";
import { changedFiles } from "../src/manifest";

test("a warm update fetches new URLs and new revisions, ignoring order, sizes and removals", () => {
  const before = [
    { url: "index.html", revision: "a", size: 80 },
    { url: "assets/old.js", revision: null, size: 120 },
    { url: "assets/vendor.js", revision: null, size: 200 },
    { url: "favicon.ico", revision: "1", size: 100 },
  ];
  const after = [
    { url: "assets/vendor.js", revision: null, size: 200 },
    { url: "index.html", revision: "b", size: 80 },
    { url: "assets/new.js", revision: null, size: 120 },
    { url: "favicon.ico", revision: "1", size: 101 },
  ];
  expect(changedFiles(before, after)).toEqual([after[1], after[2]]);
  expect(changedFiles(after, after)).toEqual([]);
  expect(changedFiles([], after)).toEqual(after);
});
