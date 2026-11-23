import { SAMPLE_LIBRARY } from "@/features/elements/specimens/library-fixture";

/** A made-up review of a sample book, for the Reviews ideas. */
export interface SampleReview {
  id: string;
  title: string;
  author: string;
  coverUrl: string;
  /** ½ to 5 in halves; 0 is finished and not rated yet. */
  rating: number;
  /** Days before today that the book was finished. */
  finishedDaysAgo: number;
  /** Days from the first page to the last, and the time read. */
  days: number;
  hours: number;
  highlights: number;
  words?: string;
  /** A highlight the review began from. */
  quote?: string;
}

const DAY = 86_400_000;

export function finishedOn(review: SampleReview, now = Date.now()) {
  return now - review.finishedDaysAgo * DAY;
}

const book = (id: string) => {
  const found = SAMPLE_LIBRARY.find((sample) => sample.book.id === id)!;
  return {
    id,
    title: found.book.title,
    author: found.book.author,
    coverUrl: found.coverUrl,
  };
};

/** The book the phone Reader has just finished. */
export const JUST_FINISHED: SampleReview = {
  ...book("elements-alice"),
  rating: 0,
  finishedDaysAgo: 0,
  days: 13,
  hours: 5.2,
  highlights: 10,
};

/** A highlight of the book, offered as the line a review keeps. */
export interface SampleHighlight {
  text: string;
  page: number;
  color: "yellow" | "green" | "blue" | "magenta";
}

/** Its highlights, newest first. */
export const JUST_FINISHED_HIGHLIGHTS: SampleHighlight[] = [
  {
    text: "It’s no use going back to yesterday, because I was a different person then.",
    page: 141,
    color: "yellow",
  },
  { text: "We’re all mad here.", page: 78, color: "green" },
  { text: "Curiouser and curiouser!", page: 12, color: "yellow" },
  {
    text: "Who in the world am I? Ah, that’s the great puzzle!",
    page: 15,
    color: "blue",
  },
];

export const SAMPLE_REVIEWS: SampleReview[] = [
  {
    ...book("elements-middlemarch"),
    rating: 5,
    finishedDaysAgo: 6,
    days: 62,
    hours: 31,
    highlights: 37,
    words:
      "Took two months and I would start it again tomorrow. Every person in it is allowed to be wrong in their own way, and the narrator forgives all of them without letting any of them off. The last paragraph is the best ending I have read.",
    quote:
      "The growing good of the world is partly dependent on unhistoric acts.",
  },
  {
    ...book("elements-walden"),
    rating: 3.5,
    finishedDaysAgo: 19,
    days: 24,
    hours: 9.5,
    highlights: 48,
    words:
      "Half of it is a man being smug about beans. The other half is some of the clearest writing on attention I know, so I highlighted a sentence on nearly every page of that half.",
  },
  {
    ...book("elements-moby"),
    rating: 4.5,
    finishedDaysAgo: 41,
    days: 55,
    hours: 22,
    highlights: 29,
    words:
      "Stranger and funnier than its reputation. The whaling chapters I was warned about turned out to be the point: the book keeps trying every way of knowing a whale and none of them holds.",
    quote: "It is not down in any map; true places never are.",
  },
  {
    ...book("elements-pride"),
    rating: 4,
    finishedDaysAgo: 73,
    days: 9,
    hours: 7,
    highlights: 12,
    words: "A reread. Faster and sharper than I remembered.",
  },
  {
    ...book("elements-frankenstein"),
    rating: 4,
    finishedDaysAgo: 102,
    days: 11,
    hours: 6,
    highlights: 15,
  },
  {
    ...book("elements-expectations"),
    rating: 2.5,
    finishedDaysAgo: 140,
    days: 48,
    hours: 16,
    highlights: 6,
    words:
      "Loved the first third on the marshes. After London it lost me for long stretches, and I finished it out of stubbornness.",
  },
  {
    ...book("elements-innocence"),
    rating: 0,
    finishedDaysAgo: 3,
    days: 17,
    hours: 8,
    highlights: 21,
  },
];
