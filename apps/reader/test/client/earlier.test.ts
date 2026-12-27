import { describe, it, expect } from "vite-plus/test";
import { parseFileId } from "@/lib/files/file-id";
import { candidate, matcher, type Work, type Mark } from "@/features/earlier/match";
import { projectHighlights } from "@/features/earlier/projection";

const work: Work = {
  id: "one",
  title: "The Garden",
  author: "Robert Stone",
  libby: [],
  cover: null,
};
const book = { ...work, id: "local", sourceFileId: parseFileId("xxh64:0011223344556677") };
const quote = "A slow and patient gardener’s work begins before the dawn";
function mark(text: string, id = "from-kindle"): Mark {
  return { text, source: "Kindle", note: "note", date: null, id };
}
function scan(marks: Mark[], required = 1, text = quote) {
  const m = matcher(book, work, required, marks);
  m.scan({ title: "Beginnings", spineItemId: "a", text }, 0);
  return m.result();
}
describe("earlier highlights", () => {
  it("requires a unique identity and corroborates variants independently", () => {
    expect(candidate(book, [work])?.required).toBe(1);
    expect(candidate({ ...book, author: "Stone, Robert" }, [work])?.required).toBe(1);
    expect(candidate({ ...book, title: "The Garden: New edition" }, [work])?.required).toBe(2);
    expect(candidate({ ...book, title: "Different" }, [work])).toBeUndefined();
    expect(candidate({ ...book, author: "Other" }, [work])).toBeUndefined();
    expect(candidate(book, [work, { ...work, id: "two" }])).toBeUndefined();
    expect(candidate(book, [{ ...work, title: "Other", readerId: book.id }])?.required).toBe(0);
    expect(scan([mark(quote), mark(quote, "second")], 2)).toBeNull();
    const other = "The seeds were carefully tucked into the soft earth";
    expect(
      scan([mark(quote), mark(other, "second")], 2, quote + ". " + other)?.passages,
    ).toHaveLength(2);
  });
  it("keeps the edition's UTF-16 offsets and separate source records", () => {
    const text = "🌱 " + quote.replace(" and ", " — and\n") + ".";
    const result = scan(
      [mark(quote.replace("’", "'")), { ...mark(quote, "second"), source: "Libby" }],
      1,
      text,
    )!;
    expect(result.passages).toHaveLength(1);
    const { highlight, marks } = result.passages[0]!;
    expect(marks.map((m) => m.source)).toEqual(["Kindle", "Libby"]);
    expect(highlight.startOffset).toBe(3);
    expect(highlight.selectedText).toBe(text.slice(3, -1));
    expect(highlight.endOffset).toBe(text.length - 1);
  });
  it("recognises an inline reference without dropping ordinary numbers", () => {
    const cited = mark(quote.replace("patient", "patient[6]"));
    expect(scan([cited])?.passages[0]?.highlight.selectedText).toBe(quote);
    expect(scan([cited], 1, quote + " " + cited.text)?.review[0]?.choices).toHaveLength(2);
    expect(scan([mark(quote.replace("patient", "patient 6"))])?.passages).toHaveLength(0);
  });
  it("never silently places weak, partial or repeated words", () => {
    const r = scan(
      [mark("dawn"), mark("patient gardener’s", "short"), mark("gard", "partial")],
      1,
      quote + " dawn",
    )!;
    expect(r.passages).toEqual([]);
    expect(r.review.map((m) => m.choices.length)).toEqual([2, 1]);
    expect(scan([mark("dawn")], 0, "dawn ".repeat(17))?.review).toEqual([]);
  });
  it("can disambiguate an occurrence by a unique chapter label", () => {
    const m = matcher(book, work, 0, [{ ...mark("patient"), chapter: "Beginnings" }]);
    m.scan({ title: "Beginnings", spineItemId: "a", text: quote }, 0);
    m.scan({ title: "End", spineItemId: "b", text: quote }, 1);
    expect(m.result()?.passages[0]?.highlight.spineItemId).toBe("a");
    m.scan({ title: "Beginnings", spineItemId: "c", text: "Another story" }, 2);
    expect(m.result()?.passages).toHaveLength(0);
  });
  it("keeps reader ink independent through hiding, visits, unlinking and removal", () => {
    const edition = {
      ...scan([mark(quote)])!,
      key: "k",
      preferenceKey: "p",
      scope: { revision: "test", positions: {} },
      hidden: false,
      separate: false,
      confirmed: [],
    };
    const original = edition.passages[0]!.highlight;
    const native = { ...original, id: "mine", createdAt: 123 };
    const projected = projectHighlights(edition, [native]);
    expect(projected.rendered).toEqual([native]);
    const note = { ...native, id: "f-note", color: "invisible" as const };
    const withNote = projectHighlights(edition, [note]);
    expect(withNote.rendered).toEqual([{ ...note, color: original.color }]);
    expect(withNote.visible.get(note.id)?.highlight).toBe(original);
    expect(projectHighlights({ ...edition, hidden: true }, [note]).rendered).toEqual([note]);
    expect(note.color).toBe("invisible");
    expect(projected.visible.get("mine")?.highlight).toBe(original);
    expect(projectHighlights(edition, []).rendered).toEqual([original]);
    expect(projectHighlights({ ...edition, hidden: true }, [native]).visible.size).toBe(0);
    expect(projectHighlights({ ...edition, hidden: true }, [], original.id).rendered).toEqual([
      original,
    ]);
    expect(
      projectHighlights({ ...edition, separate: true }, [native], original.id).rendered,
    ).toEqual([native]);
  });
});
