import { strToU8, zipSync, type Zippable } from "fflate";
import { WALDEN_PAGE } from "../../parts/sample";

/**
 * The sample books as EPUB files, so a frame's Library, Reader and
 * Highlights read them as they read any book. Each holds a few passages of
 * the public-domain text; Walden holds most, because the Reader opens it.
 */
export interface SampleText {
  /** The sample library's id, without its `elements-` prefix. */
  id: string;
  chapters: { title: string; paragraphs: string[] }[];
}

/** "Reading", the chapter the Reader opens: its first page is the Design page's. */
export const WALDEN_READING = {
  title: "Reading",
  paragraphs: [
    `${WALDEN_PAGE.marked}${WALDEN_PAGE.before}${WALDEN_PAGE.marbles}${WALDEN_PAGE.blue}${WALDEN_PAGE.after}${WALDEN_PAGE.rest}`,
    WALDEN_PAGE.next,
    "To read well, that is, to read true books in a true spirit, is a noble exercise, and one that will task the reader more than any exercise which the customs of the day esteem.",
    "How many a man has dated a new era in his life from the reading of a book.",
  ],
};

export const SAMPLE_TEXTS: SampleText[] = [
  {
    id: "walden",
    chapters: [
      {
        title: "Economy",
        paragraphs: [
          "When I wrote the following pages, or rather the bulk of them, I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, in Concord, Massachusetts, and earned my living by the labor of my hands only.",
        ],
      },
      {
        title: "Where I Lived, and What I Lived For",
        paragraphs: [
          "I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived.",
          "Time is but the stream I go a-fishing in. I drink at it; but while I drink I see the sandy bottom and detect how shallow it is. Its thin current slides away, but eternity remains.",
        ],
      },
      WALDEN_READING,
      {
        title: "Solitude",
        paragraphs: [
          "This is a delicious evening, when the whole body is one sense, and imbibes delight through every pore.",
        ],
      },
      {
        title: "Conclusion",
        paragraphs: [
          "Only that day dawns to which we are awake. There is more day to dawn. The sun is but a morning star.",
        ],
      },
    ],
  },
  {
    id: "middlemarch",
    chapters: [
      {
        title: "Prelude",
        paragraphs: [
          "Who that cares much to know the history of man, and how the mysterious mixture behaves under the varying experiments of Time, has not dwelt, at least briefly, on the life of Saint Theresa?",
        ],
      },
    ],
  },
  {
    id: "alice",
    chapters: [
      {
        title: "Down the Rabbit-Hole",
        paragraphs: [
          "Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, “and what is the use of a book,” thought Alice “without pictures or conversations?”",
        ],
      },
    ],
  },
  {
    id: "moby",
    chapters: [
      {
        title: "Loomings",
        paragraphs: [
          "Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.",
        ],
      },
    ],
  },
  {
    id: "pride",
    chapters: [
      {
        title: "Chapter 1",
        paragraphs: [
          "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
        ],
      },
    ],
  },
  {
    id: "frankenstein",
    chapters: [
      {
        title: "Letter 1",
        paragraphs: [
          "You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings.",
        ],
      },
    ],
  },
  {
    id: "innocence",
    chapters: [
      {
        title: "Book I",
        paragraphs: [
          "On a January evening of the early seventies, Christine Nilsson was singing in Faust at the Academy of Music in New York.",
        ],
      },
    ],
  },
  {
    id: "expectations",
    chapters: [
      {
        title: "Chapter I",
        paragraphs: [
          "My father’s family name being Pirrip, and my Christian name Philip, my infant tongue could make of both names nothing longer or more explicit than Pip.",
        ],
      },
    ],
  },
  {
    id: "time-machine",
    chapters: [
      {
        title: "I",
        paragraphs: [
          "The Time Traveller (for so it will be convenient to speak of him) was expounding a recondite matter to us.",
        ],
      },
    ],
  },
];

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The spine id of a sample book's chapter. */
export const chapterId = (index: number) => `chapter-${index + 1}`;

/**
 * A chapter's text as the Reader's highlights count it: the text of its
 * body, heading first, with nothing between the elements.
 */
export function chapterText(chapter: SampleText["chapters"][number]) {
  return chapter.title + chapter.paragraphs.join("");
}

/**
 * The books that arrive while a frame looks on, by screen and state. The
 * frame's library starts without them.
 */
export const ARRIVING: Record<string, readonly string[]> = {
  "library:arrived": ["frankenstein"],
  "library:adding": ["pride", "time-machine", "frankenstein", "innocence", "expectations"],
  "arrival:arrive": ["walden"],
};

/** A small EPUB 3 of a sample book: its package, contents and chapters. */
export function sampleEpub(
  text: SampleText,
  meta: { title: string; author: string },
  /** A cover image, as an EPUB holds one, for a book that arrives. */
  cover?: Uint8Array,
): Blob {
  const { chapters } = text;
  const coverItem = cover
    ? '<item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>'
    : "";
  const entries: Zippable = {
    // First and stored, as the format asks.
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ),
    "book.opf": strToU8(
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">design-sample-${text.id}</dc:identifier><dc:title>${escape(meta.title)}</dc:title><dc:creator>${escape(meta.author)}</dc:creator><dc:language>en</dc:language><dc:description>Passages for Reader’s Design page.</dc:description>${cover ? '<meta name="cover" content="cover"/>' : ""}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${coverItem}${chapters.map((_, index) => `<item id="${chapterId(index)}" href="${chapterId(index)}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${chapters.map((_, index) => `<itemref idref="${chapterId(index)}"/>`).join("")}</spine></package>`,
    ),
    "nav.xhtml": strToU8(
      `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><ol>${chapters.map((chapter, index) => `<li><a href="${chapterId(index)}.xhtml">${escape(chapter.title)}</a></li>`).join("")}</ol></nav></body></html>`,
    ),
  };
  if (cover) entries["cover.png"] = [cover, { level: 0 }];
  chapters.forEach((chapter, index) => {
    entries[`${chapterId(index)}.xhtml`] = strToU8(
      `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escape(chapter.title)}</title></head><body><h1>${escape(chapter.title)}</h1>${chapter.paragraphs.map((paragraph) => `<p>${escape(paragraph)}</p>`).join("")}</body></html>`,
    );
  });
  const bytes = zipSync(entries, { level: 6 });
  return new Blob([bytes as BlobPart], { type: "application/epub+zip" });
}

/** A PDF's first bytes, named as an EPUB: the "Not a book" arrival. */
export function notABook(): File {
  return new File([strToU8("%PDF-1.4\n% Reader Design page: not a book\n%%EOF\n")], "notes.epub", {
    type: "application/epub+zip",
  });
}
