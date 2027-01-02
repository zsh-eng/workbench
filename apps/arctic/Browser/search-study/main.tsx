import { createRoot } from "react-dom/client";
import { Find, type StudyDocument } from "@workbench/search-study";
import { ShelfArt } from "../src/typography/ShelfArt";
import "@workbench/elements/type.css";
import "../src/typography/palettes.css";
import "../src/typography/colours.css";
import "../src/typography/shelf.css";
import "@workbench/search-study/styles.css";
import "./shelf.css";
import inlet from "../src/artwork/inlet.webp";
import notebook from "../src/artwork/notebook.webp";
import palettes from "../src/artwork/palettes.webp";
import glass from "../src/artwork/glass.webp";

// Fictional bylines, original sample prose and Arctic's own shelf artwork.
function essay(
  id: string,
  title: string,
  author: string,
  publication: string,
  image: string,
  paragraphs: string[],
): StudyDocument {
  return {
    id,
    title,
    author,
    publication,
    image,
    passages: paragraphs.map((text, i) => ({ id: String(i), text })),
  };
}
const documents = [
  essay("inlet", "The hour before the sun comes up", "Iris Bell", "Field Studies", inlet, [
    "Every morning for a month I walked down to the inlet with a camera, a kitchen timer and a small square of white paper. The first photograph was always black.",
    "I had come to watch the colour of the water change. The first light reached the opposite shore at six, though the sun itself took another twenty minutes to cross the ridge.",
    "The fishing boats came next. At that distance I could see their wakes long before I could hear the engines.",
    "I set the paper on the stone wall. In the morning light it looked blue. By the time I packed up, it was the colour of warm milk.",
    "At home I put the photographs side by side. The water had changed less than anything else in the frame.",
  ]),
  essay("glass", "Looking through a pane of old glass", "Ellis Reed", "Object Lessons", glass, [
    "I grew up in a house with windows that made the neighbours’ rooflines ripple. A walk across the kitchen could move a chimney several feet.",
    "The glazier kept a box of old panes in his workshop. Held against the light, each one had a different pattern of lines and bubbles, like a fingerprint.",
    "He let me pick out a piece and marked the cut with a single sweep of a steel wheel. Then he tapped the glass from below. It broke with the sound of a fingernail on a teacup.",
    "For a long time I thought those waves were evidence of the age of the house. They were there the day the windows went in.",
  ]),
  essay("paper", "What I keep in a field notebook", "Mira Chen", "The Long Walk", notebook, [
    "I buy the smallest book that opens flat. Most pages hold a single pencil drawing, a place name and the time of day.",
    "It takes a little practice to leave the paper alone. A patch of sky reflected on water is often best described by drawing everything around it.",
    "One morning I drew a line for the harbour wall and stopped. By the time I looked up again, a shaft of light had cut the whole scene in two.",
    "That page has only a date and one line. I can still tell you which way the wind was blowing.",
  ]),
  essay("colour", "Five colours for a landscape", "Theo Park", "Pigment", palettes, [
    "The painter handed us five small tubes and asked us to make a landscape without opening the blue.",
    "We started with yellow ochre and a dab of black. On white paper the mixture made a green that was almost grey. Against the rust of the hills it looked bright.",
    "In late afternoon the light flattened the valley. For a few minutes the most distant hill and the roof of the shed in front of me were exactly the same colour.",
    "By the time we put down our brushes, I had forgotten about the blue.",
  ]),
];
createRoot(document.getElementById("root")!).render(
  <Find
    kind="article"
    documents={documents}
    examples={["light", "paper water", '"the light"']}
    art={(doc) => <ShelfArt src={doc.image} />}
    brand={
      <h1>
        <svg aria-hidden="true" viewBox="0 0 36 31" width="25" height="22">
          <path
            d="M4 16a14 14 0 1 1 28 0M1 18h34v2H1zm4 5h26v1.7H5zm6 4h14v1.4H11z"
            fill="currentColor"
          />
        </svg>
        Arctic
      </h1>
    }
  />,
);
