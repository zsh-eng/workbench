import { CHAPTERS, seedNotes } from "../lab-content";
import type { LabColor, LabNote } from "../lab-model";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 28 chapters matching the chapter spread of a real long non-fiction book
 * (benchmarked against a 103-entry, 28-chapter, 21-day Reader notebook).
 */
export const STREAM_CHAPTERS: readonly {
  id: string;
  numeral: string;
  title: string;
  start: number;
}[] = [
  ...CHAPTERS,
  { id: "xiii", numeral: "XIII", title: "Looking-Glass House", start: 104 },
  {
    id: "xiv",
    numeral: "XIV",
    title: "The Garden of Live Flowers",
    start: 118,
  },
  { id: "xv", numeral: "XV", title: "Looking-Glass Insects", start: 132 },
  { id: "xvi", numeral: "XVI", title: "Tweedledum and Tweedledee", start: 146 },
  { id: "xvii", numeral: "XVII", title: "Wool and Water", start: 162 },
  { id: "xviii", numeral: "XVIII", title: "Humpty Dumpty", start: 176 },
  { id: "xix", numeral: "XIX", title: "The Lion and the Unicorn", start: 192 },
  { id: "xx", numeral: "XX", title: "It’s My Own Invention", start: 208 },
  { id: "xxi", numeral: "XXI", title: "Queen Alice", start: 224 },
  { id: "xxii", numeral: "XXII", title: "Shaking", start: 238 },
  { id: "xxiii", numeral: "XXIII", title: "Waking", start: 248 },
  { id: "xxiv", numeral: "XXIV", title: "Which Dreamed It?", start: 256 },
  { id: "xxv", numeral: "XXV", title: "The Snark’s Landing", start: 268 },
  { id: "xxvi", numeral: "XXVI", title: "The Bellman’s Map", start: 282 },
  { id: "xxvii", numeral: "XXVII", title: "The Baker’s Tale", start: 296 },
  { id: "xxviii", numeral: "XXVIII", title: "The Vanishing", start: 312 },
];

const CHAPTER_BY_ID = new Map(STREAM_CHAPTERS.map((c) => [c.id, c]));
const CHAPTER_INDEX_BY_ID = new Map(
  STREAM_CHAPTERS.map((c, index) => [c.id, index]),
);

export function streamChapterOf(id: string) {
  return CHAPTER_BY_ID.get(id) ?? STREAM_CHAPTERS[0]!;
}

export function streamChapterOrder(id: string) {
  return CHAPTER_INDEX_BY_ID.get(id) ?? 0;
}

/**
 * Varied quote passages spanning 44 chars to 610 chars (including multi-paragraph
 * excerpts with newline breaks), mirroring the length distribution of a dense
 * non-fiction reading notebook.
 */
const QUOTE_POOL: readonly string[] = [
  "Begin at the beginning, and go on till you come to the end: then stop.",
  "Why, sometimes I’ve believed as many as six impossible things before breakfast.",
  "It takes all the running you can do, to keep in the same place. If you want to get somewhere else, you must run at least twice as fast as that.",
  "When I use a word, it means just what I choose it to mean—neither more nor less. The question is which is to be master—that’s all.",
  "You see, a map that is a perfect blank is the only kind a crew can truly understand without arguing over north, south, or the names of distant reefs.",
  "Now, here, you see, it takes a peculiar sort of discipline to notice when the rules of a game have quietly shifted mid-sentence, because everyone around the table behaves as though the new arrangement had always been the obvious one.",
  "What is the use of a book without pictures or conversations? So she was considering in her own mind, as well as she could, whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.",
  "She generally gave herself very good advice, though she very seldom followed it, and sometimes she scolded herself so severely as to bring tears into her eyes; and once she remembered trying to box her own ears for having cheated herself in a game of croquet she was playing against herself.",
  "The rule is, jam to-morrow and jam yesterday—but never jam to-day.\n\nIt must come sometimes to ‘jam to-day,’ Alice objected. No, it can’t, said the Queen. It’s jam every other day: to-day isn’t any other day, you know.",
  "Everything’s got a moral, if only you can find it. And the moral of that is—‘Take care of the sense, and the sounds will take care of themselves.’ Yet the Duchess squeezed closer with every maxim, as if certainty itself could be enforced by proximity alone, while Alice kept looking back toward the croquet lawn to see whether the flamingos had remembered how to stay straight.",
  "In another moment down went Alice after it, never once considering how in the world she was to get out again. The rabbit-hole went straight on like a tunnel for some way, and then dipped suddenly down, so suddenly that Alice had not a moment to think about stopping herself before she found herself falling down a very deep well.\n\nEither the well was very deep, or she fell very slowly, for she had plenty of time as she went down to look about her and to wonder what was going to happen next. First, she tried to look down and make out what she was coming to, but it was too dark to see anything.",
  "If everybody minded their own business, the world would go round a deal faster than it does.",
  "How puzzling all these changes are! I’m never sure what I’m going to be, from one minute to another. However, I’ve got back to my right size: the next thing is, to get into that beautiful garden—how is that to be done, I wonder?",
  "The horror of that moment I shall never, never forget. You will, though, if you don’t make a memorandum of it.",
  "There is a sort of memory that only works backwards, and another that works both ways—which sounds convenient until you realize you begin crying out before your finger ever touches the pin, and the bandage has to be fastened before the accident arrives.",
  "No! No! Sentence first—verdict afterwards! Stuff and nonsense, said Alice loudly. The idea of having the sentence first! Hold your tongue! said the Queen, turning purple.",
];

const NOTE_POOL: readonly string[] = [
  "Sharp framing.",
  "Reminds me of the intro chapter.",
  "Notice how the tone shifts from playful to genuinely anxious in one line.",
  "Key tension of the whole book: rules that sound logical locally still produce absurdity globally.",
  "Good quote to pull into the chapter summary later — pairs well with the courtroom scene.",
  "Worth re-reading alongside Chapter II; both treat scale and memory as unstable instruments rather than fixed backdrops. The humor softens how disorienting the premise really is.",
];

const THOUGHT_POOL: readonly string[] = [
  "Pacing picks up noticeably in the second half — shorter exchanges, sharper turns.",
  "Funny how often Alice argues on procedure instead of questioning the premise itself.",
  "Compare this with the earlier hall scene: the doors change, the feeling of being slightly too large or too small stays constant.",
  "Note to self: revisit the chess-board structure after finishing the Looking-Glass chapters.",
  "The dialogue carries almost all the world-building; description only arrives when Alice pauses to get her bearings.",
];

const COLOR_WEIGHTED: readonly LabColor[] = [
  "blue",
  "blue",
  "blue",
  "blue",
  "green",
  "green",
  "green",
  "yellow",
  "magenta",
];

/**
 * Generates a realistic 108-entry notebook matching a dense real-world book
 * (108 entries, 28 chapters, 21 reading days, 44–610 char single- and
 * multi-paragraph highlights, attached notes, and standalone thoughts), with
 * the familiar recent Alice entries anchored at the newest end.
 */
export function seedDenseStreamNotes(): LabNote[] {
  const now = Date.now();
  const generated: LabNote[] = [];

  // 96 earlier entries distributed across 18 historical days (days 3..21 ago)
  // and across all 28 chapters.
  for (let i = 0; i < 96; i++) {
    const progress = i / 95; // 0 = oldest (21 days ago), 1 = 3 days ago
    const dayBucket = Math.round(21 - progress * 18); // 21..3 days ago (19 distinct older days)
    const withinDayOffset = ((i * 37) % 12) * 35 * 60_000;
    const createdAt = now - dayBucket * DAY_MS - withinDayOffset;

    const chapterIndex = Math.min(
      STREAM_CHAPTERS.length - 1,
      Math.floor(progress * STREAM_CHAPTERS.length),
    );
    const chapter = STREAM_CHAPTERS[chapterIndex]!;
    const nextChapter = STREAM_CHAPTERS[chapterIndex + 1];
    const span = nextChapter
      ? Math.max(1, nextChapter.start - chapter.start)
      : 12;
    const page = chapter.start + ((i * 3) % span);

    // ~10% standalone thoughts, ~20% highlights with attached notes, ~70% pure highlights
    const isStandalone = i % 11 === 4;
    if (isStandalone) {
      generated.push({
        id: `hist-thought-${i}`,
        chapter: chapter.id,
        page,
        color: "invisible",
        quote: null,
        text: THOUGHT_POOL[i % THOUGHT_POOL.length]!,
        createdAt,
        range: null,
      });
      continue;
    }

    const hasNote = i % 5 === 0;
    const color = COLOR_WEIGHTED[i % COLOR_WEIGHTED.length]!;
    generated.push({
      id: `hist-hl-${i}`,
      chapter: chapter.id,
      page,
      color,
      quote: QUOTE_POOL[i % QUOTE_POOL.length]!,
      text: hasNote ? NOTE_POOL[Math.floor(i / 5) % NOTE_POOL.length]! : "",
      createdAt,
      range: null,
    });
  }

  // Keep the 10 rich recent Alice entries + 2 recent standalone thoughts at the bottom
  const recent = seedNotes();
  const earlierThought = [...generated].reverse().find((n) => !n.quote);
  return [
    ...generated,
    ...recent,
    {
      id: "seed-thought-scale",
      chapter: "ii",
      page: 16,
      color: "invisible",
      quote: null,
      text: "Notice how every size change happens right after Alice reaches for something she wants.",
      createdAt: now - 1.4 * DAY_MS,
      range: null,
      ...(earlierThought
        ? {
            replyToNoteId: earlierThought.id,
            replyPreview: earlierThought.text.slice(0, 160),
            replyToPage: earlierThought.page,
          }
        : {}),
    },
    {
      id: "seed-thought-pace",
      chapter: "ii",
      page: 16,
      color: "invisible",
      quote: null,
      text: "Re-reading Chapter II slowly — the comedy hides how disorienting the hall really is.",
      createdAt: now - 0.008 * DAY_MS,
      range: null,
    },
  ];
}
