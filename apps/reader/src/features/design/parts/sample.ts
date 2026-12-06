import { SAMPLE_LIBRARY } from "@/features/design/sample-library";
import type { ChapterEntry } from "@/features/reader/types";
import type { Book, TOCItem } from "@/lib/db";
import {
  READER_FONT_SIZE_DEFAULT_PX,
  type ReaderSettings,
} from "@/types/reader.types";

/**
 * The sample book of the Parts page: Henry David Thoreau's "Walden"
 * (1854, public domain), open in "Reading". Nothing here is the visitor's:
 * the books, covers, pages and sessions are made up, and none is stored.
 */

/** Chapters of "Walden", with the page each starts on, of 268. */
const CHAPTERS: [title: string, page: number][] = [
  ["Economy", 1],
  ["Where I Lived, and What I Lived For", 58],
  ["Reading", 71],
  ["Sounds", 80],
  ["Solitude", 93],
  ["Visitors", 101],
  ["The Bean-Field", 110],
  ["The Village", 119],
  ["The Ponds", 123],
  ["Baker Farm", 141],
  ["Higher Laws", 147],
  ["Brute Neighbors", 156],
  ["House-Warming", 166],
  ["Former Inhabitants; and Winter Visitors", 179],
  ["Winter Animals", 190],
  ["The Pond in Winter", 198],
  ["Spring", 211],
  ["Conclusion", 228],
  ["On the Duty of Civil Disobedience", 241],
];

export const WALDEN_PAGES = { current: 74, total: 268 };

export const WALDEN_CHAPTERS: ChapterEntry[] = CHAPTERS.map(
  ([title], index) => ({
    index,
    spineItemId: `walden-${index + 1}`,
    href: `walden-${index + 1}.xhtml`,
    title,
  }),
);

export const WALDEN_TOC: TOCItem[] = WALDEN_CHAPTERS.map((entry) => ({
  label: entry.title,
  href: entry.href,
}));

export const WALDEN_START_PAGES = CHAPTERS.map(([, page]) => page);

/** The chapter the sample page is in. */
export const WALDEN_READING = WALDEN_CHAPTERS[2]!;

/** The sample books, with their typeset covers. */
const sample = (id: string) =>
  SAMPLE_LIBRARY.find((entry) => entry.book.id === `elements-${id}`)!;

export const WALDEN = sample("walden");
export const MIDDLEMARCH = sample("middlemarch");
export const ALICE = sample("alice");

/** Walden as the Reader's tools head it, under an id that no library holds. */
export const WALDEN_BOOK: Book = {
  ...WALDEN.book,
  id: "design-walden",
  toc: WALDEN_TOC,
};

/**
 * The page open in the phone, from "Reading". The first sentence and a
 * phrase in the second are marked, as a reader might mark them.
 */
export const WALDEN_PAGE = {
  marked:
    "The symbol of an ancient man’s thought becomes a modern man’s speech.",
  before:
    " Two thousand summers have imparted to the monuments of Grecian literature, as to her marbles, only a ",
  blue: "maturer golden and autumnal tint,",
  after:
    " for they have carried their own serene and celestial atmosphere into all lands to protect them against the corrosion of time. Books are the treasured wealth of the world and the fit inheritance of generations and nations. Books, the oldest and the best, stand naturally and rightfully on the shelves of every cottage. They have no cause of their own to plead, but while they enlighten and sustain the reader his common sense will not refuse them.",
  next: "The works of the great poets have never yet been read by mankind, for only great poets can read them. They have only been read as the multitude read the stars, at most astrologically, not astronomically.",
};

/** Reader's own settings for a new reader, for the sample's sheets. */
export const SAMPLE_SETTINGS: ReaderSettings = {
  fontSize: READER_FONT_SIZE_DEFAULT_PX,
  lineHeight: 1.5,
  fontFamily: "lora",
  theme: "light",
  dayTheme: "light",
  nightTheme: "dark",
  textAlign: "left",
  contentWidth: "narrow",
  publisherBookStylingEnabled: false,
  matchPublisherBodyTextSize: false,
  pageAnimationsEnabled: true,
  showPageNumbers: true,
  showRunningTitles: true,
};

/** The highlights of the sample Notebook and Highlights: passages of "Reading". */
export const WALDEN_HIGHLIGHTS = [
  {
    id: "walden-1",
    ink: "yellow",
    text: "Books are the treasured wealth of the world and the fit inheritance of generations and nations.",
  },
  {
    id: "walden-2",
    ink: "blue",
    text: "Books, the oldest and the best, stand naturally and rightfully on the shelves of every cottage.",
  },
  {
    id: "walden-3",
    ink: "yellow",
    text: "The works of the great poets have never yet been read by mankind, for only great poets can read them.",
  },
  {
    id: "walden-4",
    ink: "green",
    text: "How many a man has dated a new era in his life from the reading of a book.",
  },
] as const;
