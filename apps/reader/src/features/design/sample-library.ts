import type { Book } from "@/lib/db";
import type { FileId } from "@/lib/files/types";
import prideAndPrejudiceCover from "./covers/pride-and-prejudice.webp";
import timeMachineCover from "./covers/the-time-machine.webp";

/**
 * The Design pages' sample library: public-domain books, the same on the
 * Parts page, in the Screens page's frames, and on the Sessions page with
 * `?sample`. Nothing here is the visitor's.
 */
export interface SampleBook {
  book: Book;
  /** A typeset cover as an SVG data URL, or a real cover (`covers/`). */
  coverUrl: string;
  /** Share read, from 0 to 1. */
  progress: number;
}

/** A plain typeset cover, as an SVG data URL. */
function cover(lines: string[], author: string, paper: string, ink: string) {
  const title = lines
    .map(
      (line, index) =>
        `<text x="100" y="${118 + index * 30}" text-anchor="middle" font-family="Georgia, serif" font-size="25" fill="${ink}">${line}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="${paper}"/><rect x="12" y="12" width="176" height="276" fill="none" stroke="${ink}" stroke-opacity="0.4"/>${title}<text x="100" y="252" text-anchor="middle" font-family="Georgia, serif" font-size="${author.length > 15 ? 9.5 : 12}" letter-spacing="1.5" fill="${ink}" fill-opacity="0.8">${author.toUpperCase()}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function sample(
  id: string,
  title: string,
  author: string,
  coverUrl: string,
  progress: number,
): SampleBook {
  return {
    book: {
      id: `elements-${id}`,
      sourceFileId: `elements-${id}` as FileId,
      title,
      author,
      fileSize: 0,
      dateAdded: 0,
      metadata: {},
      manifest: [],
      spine: [],
      toc: [],
      cover: null,
    },
    coverUrl,
    progress,
  };
}

/**
 * Public-domain books. The first five are being read. Pride and Prejudice
 * (George Allen, 1894) and The Time Machine (Heinemann, 1895) have their
 * real covers; the rest are set in type. See docs/DESIGN.md for the
 * covers' sources.
 */
export const SAMPLE_LIBRARY: SampleBook[] = [
  sample(
    "middlemarch",
    "Middlemarch",
    "George Eliot",
    cover(["Middlemarch"], "George Eliot", "#7a2e2a", "#f1e4cf"),
    0.42,
  ),
  sample(
    "alice",
    "Alice's Adventures in Wonderland",
    "Lewis Carroll",
    cover(
      ["Alice's", "Adventures in", "Wonderland"],
      "Lewis Carroll",
      "#c9b79c",
      "#3b2f2a",
    ),
    0.09,
  ),
  sample(
    "moby",
    "Moby-Dick; or, The Whale",
    "Herman Melville",
    cover(["Moby-Dick"], "Herman Melville", "#1f3550", "#e8eef2"),
    0.71,
  ),
  sample(
    "pride",
    "Pride and Prejudice",
    "Jane Austen",
    prideAndPrejudiceCover,
    0.25,
  ),
  sample(
    "walden",
    "Walden",
    "Henry David Thoreau",
    cover(["Walden"], "Henry David Thoreau", "#5d6b3c", "#f0ead8"),
    0.88,
  ),
  sample(
    "frankenstein",
    "Frankenstein",
    "Mary Shelley",
    cover(["Frankenstein"], "Mary Shelley", "#2b2b2b", "#d9d2c3"),
    0,
  ),
  sample(
    "innocence",
    "The Age of Innocence",
    "Edith Wharton",
    cover(["The Age of", "Innocence"], "Edith Wharton", "#d8c3c0", "#4a2b33"),
    0,
  ),
  sample(
    "expectations",
    "Great Expectations",
    "Charles Dickens",
    cover(["Great", "Expectations"], "Charles Dickens", "#e9e1cf", "#2a2a2a"),
    0,
  ),
  sample(
    "time-machine",
    "The Time Machine",
    "H. G. Wells",
    timeMachineCover,
    0,
  ),
];
