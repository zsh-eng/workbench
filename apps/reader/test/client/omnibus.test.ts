import { describe, it, expect } from "vite-plus/test";
import { matcher, preserveChoices, type Mark, type Work } from "@/features/earlier/match";
import { playLocations } from "@/features/earlier/play-position";
import { volumes } from "@/features/earlier/volumes";
import { parseFileId } from "@/lib/files/file-id";

const book = {
  id: "local",
  title: "Collected Works",
  author: "June Brown",
  sourceFileId: parseFileId("xxh64:0011223344556677"),
  toc: ["Summer", "Winter"].map((label, i) => ({ label, href: i + ".html", children: [] })),
  spine: [0, 1].map((i) => ({ idref: String(i), linear: true })),
  manifest: [0, 1].map((i) => ({
    id: String(i),
    href: i + ".html",
    mediaType: "application/xhtml+xml",
  })),
};
function work(title: string): Work {
  return {
    id: title,
    title,
    author: "Brown June",
    libby: [],
    cover: null,
    playBooks: {
      titles: [title],
      marks: [{ date: "2021-10-01", text: "garden", kind: "highlight", note: "", page: 1 }],
    },
  };
}
const works = [work("Summer"), work("Winter")];
function play(text: string, page: number, band?: number): Mark {
  return { text, page, pageBand: band, source: "Play Books", id: text, note: "", date: null };
}
function fit(needle: Mark, extra = "", source = "garden", duplicate = false) {
  const anchors = ["seabirds", "moonrise", "sunlight", "starlight", "sunrise"].map((s, i) =>
    play(s, 1 + i * 5, 0),
  );
  const scan = matcher(book, works[0]!, 2, [...anchors, needle]);
  for (let i = 1; i <= 21; i++) {
    let text = anchors.find((a) => a.page === i)?.text ?? "";
    if (i === 9) text = source + " ".repeat(1400) + extra;
    if (duplicate && i === 15) text = source;
    scan.scan({ title: "Day", text, spineItemId: "s" + i }, i - 1);
  }
  return scan.result();
}
describe("collected editions", () => {
  it("partitions the spine by unambiguous work and author", () => {
    expect(volumes(book, works).map((v) => [v.work.id, v.start, v.end])).toEqual([
      ["Summer", 0, 1],
      ["Winter", 1, 2],
    ]);
    expect(volumes({ ...book, author: "Other" }, works)).toEqual([]);
    expect(
      volumes({ ...book, toc: book.toc.map((t) => ({ ...t, href: "0.html#x" })) }, works),
    ).toEqual([]);
    expect(volumes(book, [...works, work("Winter")])).toEqual([]);
  });
  it("can read the individual works through a Goodreads-only collection link", () => {
    const parent: Work = {
      ...work(book.title),
      readerId: book.id,
      playBooks: undefined,
      goodreads: { shelf: "read", rating: null, dateRead: null, review: "" },
    };
    expect(volumes(book, [parent, ...works]).map((v) => v.work.title)).toEqual([
      "Summer",
      "Winter",
    ]);
  });
  it("rejects conflicting offsets within one chapter", () => {
    const points = [1, 5, 10, 15, 20, 25].map((page, i) => ({
      mark: play("unique" + i, page, 0),
      overflow: false,
      hits: [{ spine: 1, pageEstimate: page + 0.1 - (i === 2 ? 1 : 0), partial: false }],
    }));
    expect(playLocations(points).size).toBe(0);
  });
  it("uses the source page to resolve a repeated word and the optional band within a page", () => {
    const page = fit(play("garden", 9), "garden", "garden", true)!;
    expect(page.review[0]?.choices).toHaveLength(2);
    const refined = fit(play("garden", 9, 3), "garden", "garden", true)!;
    expect(refined.passages.find((p) => p.marks[0]?.text === "garden")?.highlight).toMatchObject({
      spineItemId: "s9",
      startOffset: 1406,
    });
    expect(fit(play("garden", 9, 0), "", "garden, garden")?.review[0]?.choices).toHaveLength(2);
  });
  it("migrates only explicitly chosen positions if an edition loses its witnesses", () => {
    const old = fit(play("garden", 9), "garden")!;
    const item = old.review[0]!;
    const choices = { 0: item.choices[1]!.highlight.id };
    expect(old.passages.length).toBeGreaterThan(0);
    expect(preserveChoices(undefined, old, choices)).toMatchObject({
      passages: [],
      review: [{ mark: item.mark, legacyIndex: 0 }],
    });
    expect(preserveChoices(undefined, old, { 0: "missing" }).review).toEqual([]);
    const auto = { highlight: item.choices[0]!.highlight, marks: [item.mark] };
    const migrated = preserveChoices(
      { ...old, passages: [...old.passages, auto], review: [] },
      old,
      choices,
    );
    expect(migrated.passages).toEqual(old.passages);
    expect(migrated.review[0]?.legacyIndex).toBe(0);
    const extra = { ...item.choices[0]!, highlight: { ...auto.highlight, id: "new-option" } };
    const updated = preserveChoices(
      { ...old, review: [{ mark: item.mark, choices: [extra] }] },
      old,
      choices,
    );
    expect(updated.review[0]?.choices).toEqual([...item.choices, extra]);
  });
  it("keeps the reference number outside the matched text", () => {
    expect(fit(play("garden", 9), "", "garden31")?.passages.at(-1)?.highlight.selectedText).toBe(
      "garden",
    );
  });
  it("does not mix pagination from unrelated editions or trust the wrong page", () => {
    expect(fit({ ...play("garden", 9), edition: "other" })?.review).toHaveLength(1);
    expect(
      fit(play("garden", 450))?.passages.some((p) => p.highlight.selectedText === "garden"),
    ).toBe(false);
  });
});
