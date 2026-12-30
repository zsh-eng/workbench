import { expect, test } from "bun:test";
import { match, address, duplicateHeading } from "./match";
import type { Quote } from "@workbench/arctic-web/anchor";

function quote(exact: string, prefix = "", suffix = ""): Quote {
  return { exact, prefix, suffix, start: 0 };
}
test("preserves document query parameters, sorting, escapes and duplicates", () => {
  expect(address("https://Blog.example:443/post?a=%20&utm_source=rss&issue=01&a=+#intro")).toBe(
    "https://blog.example/post?a=%20&issue=01&a=+",
  );
  expect(address("https://blog.example/post?utm_campaign=one")).toBe("https://blog.example/post");
  expect(address("https://blog.example/post?utm_version=1")).not.toBe(
    address("https://blog.example/post?utm_version=2"),
  );
  expect(address("https://name:secret@blog.example/post")).toBeNull();
});
test("remaps soft hyphens and publisher whitespace to original UTF-16 positions", () => {
  const text = "A 🗻  \nblock\u00adstore and a cache.";
  const result = match(text, quote("🗻 blockstore and a cache."));
  expect(result).toEqual({ start: 2, end: text.length });
});
test("matches the second occurrence by context and never breaks a tie by index", () => {
  const phrase = "read the latest version";
  const text = "First " + phrase + ". Then " + phrase + "!";
  expect(match(text, quote(phrase, "Then ", "!"))?.start).toBe(text.lastIndexOf(phrase));
  expect(match(text, quote(phrase))).toBeNull();
  expect(match(text, quote("a missing sentence from the original"))).toBeNull();
  expect(match(text, quote("Then"))).toBeNull();
});
test("recognizes a publisher prefix, not a related subsection", () => {
  expect(duplicateHeading("bliki: Two Hard Things", "Two Hard Things")).toBeTrue();
  expect(duplicateHeading("Two Hard Things", "Two  hard things")).toBeTrue();
  expect(duplicateHeading("Two Hard Things", "Hard Things")).toBeFalse();
  expect(
    duplicateHeading(
      "Go Slices: usage and internals - The Go Programming Language",
      "Go Slices: usage and internals",
    ),
  ).toBeTrue();
  expect(
    duplicateHeading("Go Slices: usage and internals - The Go Programming Language", "Go Slices"),
  ).toBeFalse();
});
