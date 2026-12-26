import { bookSlug, readerBookId, readerPath } from "@/lib/book-url";
import { expect, it } from "vite-plus/test";

const id = "1722603846720-012345678";
it("keeps legacy links and opens renamed or duplicate titles by identity", () => {
  expect(readerBookId(id)).toBe(id);
  const path = readerPath(id, "Alice’s Adventures in Wonderland!");
  expect(path).toMatch(/^\/reader\/alices-adventures-in-wonderland~[a-z0-9]{17}$/);
  expect(readerBookId(path.split("/")[2].replace("alice", "old"))).toBe(id);
  expect(readerPath("1722603846721-012345678", "Alice’s Adventures in Wonderland!")).not.toBe(path);
});

it("keeps titles in one readable segment, including Unicode and punctuation-only books", () => {
  expect(decodeURIComponent(readerPath(id, "三体 / 逃亡? #1"))).toContain("/reader/三体-逃亡-1~");
  expect(readerPath(id, "..///")).toContain("/reader/book~");
  expect(readerPath(id, "Title ".repeat(500)).length).toBeLessThan(100);
  for (const key of [
    "test",
    "日本語/测试?%",
    "abc~xyz",
    "1679712133123-z",
    "a3ee3460-5bab-4a94-9b0e-8ee22191cabb",
  ]) {
    expect(readerBookId(decodeURIComponent(readerPath(key, "Book").slice(8)))).toBe(key);
  }
  expect(readerBookId("book~_z")).toBe("book~_z");
});

it("distinguishes imported editions without putting source identifiers into the URL", () => {
  const privateKey = "external:/source/file.epub";
  expect(bookSlug(privateKey, "Klara and the Sun")).toMatch(/^klara-and-the-sun~[a-z0-9]+$/);
  expect(bookSlug(privateKey, "A")).not.toBe(bookSlug(privateKey + "2", "A"));
});
