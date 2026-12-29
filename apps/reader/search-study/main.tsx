import { createRoot } from "react-dom/client";
import { Find, type StudyDocument } from "@workbench/search-study";
import { SAMPLE_LIBRARY } from "../src/features/design/sample-library";
import { SAMPLE_TEXTS } from "../src/features/design/screens/frame/books";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/eb-garamond/latin-400.css";
import "@fontsource/eb-garamond/latin-500.css";
import "@fontsource/lora/latin-400.css";
import "@workbench/search-study/styles.css";
import "./library.css";

// Additional public-domain passages next to the Reader design library.
const more: Record<string, string[]> = {
  "time-machine": [
    "His grey eyes shone and twinkled, and his usually pale face was flushed and animated. The fire burned brightly, and the soft radiance of the incandescent lights in the lilies of silver caught the bubbles that flashed and passed in our glasses.",
    "“You must follow me carefully. I shall have to controvert one or two ideas that are almost universally accepted.”",
    "“There are really four dimensions, three which we call the three planes of Space, and a fourth, Time.”",
    "“There is no difference between Time and any of the three dimensions of Space except that our consciousness moves along it.”",
  ],
  alice: [
    "There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, “Oh dear! Oh dear! I shall be late!”",
    "In another moment down went Alice after it, never once considering how in the world she was to get out again.",
    "Either the well was very deep, or she fell very slowly, for she had plenty of time as she went down to look about her and to wonder what was going to happen next.",
    "First, she tried to look down and make out what she was coming to, but it was too dark to see anything; then she looked at the sides of the well, and noticed that they were filled with cupboards and book-shelves.",
  ],
  pride: [
    "However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.",
    "“My dear Mr. Bennet,” said his lady to him one day, “have you heard that Netherfield Park is let at last?”",
    "Mr. Bennet replied that he had not.",
  ],
  moby: [
    "It is a way I have of driving off the spleen and regulating the circulation.",
    "Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people’s hats off—then, I account it high time to get to sea as soon as I can.",
    "There now is your insular city of the Manhattoes, belted round by wharves as Indian isles by coral reefs—commerce surrounds it with her surf.",
  ],
};
const documents: StudyDocument[] = SAMPLE_TEXTS.map(({ id, chapters }) => {
  const { book, coverUrl } = SAMPLE_LIBRARY.find((row) => row.book.id === "elements-" + id)!;
  return {
    id,
    title: book.title,
    author: book.author,
    image: coverUrl,
    resume: id === "walden" ? "2.0" : undefined,
    passages: chapters.flatMap(({ title, paragraphs }, chapter) =>
      [...paragraphs, ...(chapter === 0 ? (more[id] ?? []) : [])].map((text, i) => ({
        id: chapter + "." + i,
        text,
        section: title,
        sectionId: String(chapter),
      })),
    ),
  };
});
createRoot(document.getElementById("root")!).render(
  <Find kind="book" documents={documents} examples={["time", "reading book", '"in the woods"']} />,
);
