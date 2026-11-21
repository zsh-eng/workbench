# Highlights: one library for Reader, Arctic and Spaced

A proposal, 21 November 2026. Nothing here is built yet.

## What there is

**Reader** uses `@zsh-eng/text-highlighter` 0.3 (`packages/text-highlighter`,
our own, published under MIT). A highlight is character offsets into a
chapter's text, its text, and 50 characters on each side. The Reader paints by
wrapping `<mark>` elements into the chapter's HTML
(`highlight-virtualization.ts`): pagination measures them, and the pen strokes
read their rects (`marker/MarkerStrokes.tsx`). The context is stored but only
checks a note's place (`note-locations.ts`), which gives up when it does not
match. Nothing finds a passage again when its offsets move. `applyHighlights`
walks the chapter's text once for each highlight.

**Arctic** stores a quote: the exact text, 48 characters before and after, and
its start as a hint. `locate` tries the hint, then a single match with its
context, then context compared without spaces. A quote it cannot place stays in
Notes rather than marking the wrong passage. It paints with the CSS Custom
Highlight API, so the article's DOM is unchanged, with `<mark>` as the
fallback on older WebKit. A tap is tested against the cached ranges. The code
exists twice, by hand: `Resources/annotations.js` for iPhone and Mac, and
`Browser/src/annotations.ts` for the web ("the phone's annotations.js, on this
app's DOM").

**Spaced** has none.

The two models are one model under different names, the W3C Web Annotation
text quote and text position selectors:

| Reader         | Arctic   |
| -------------- | -------- |
| `selectedText` | `exact`  |
| `textBefore`   | `prefix` |
| `textAfter`    | `suffix` |
| `startOffset`  | `start`  |

So no stored record has to change.

## Proposal

Grow `text-highlighter` into that library, version 1.0, instead of starting
another. It has four layers, and each works alone:

1. **Anchor**, plain strings and no DOM: `Quote`; `quoteAt(text, start, end)`;
   `locate(text, quote)`, Arctic's algorithm, which also says whether the quote
   was where it was saved, moved, or missing. It runs in a worker or a test,
   and against any text an app calls canonical, such as the Reader's
   pagination text.
2. **Text index**, on the DOM: `indexText(root, { skip })` walks the text once
   per render for every highlight; `rangeAt`, `offsetOf`, and
   `quoteOf(root, range)` for a selection.
3. **Paint**: `paint(name, ranges)` with CSS highlights; `markRanges(root,
ranges)` wraps `<mark>`s, for the Reader and as the fallback;
   `passageAt(ranges, x, y)` for taps.
4. **React**: `useHighlighter`, on top, as now.

### Reader

It keeps its `<mark>`s and its canonical-text offsets, and gains:

- A highlight whose offsets move, after a book is imported again or the
  sanitiser changes, finds its passage again. Today it is lost or rejected.
- One text walk per chapter in place of one per highlight.

### Arctic

The web app imports the package. `Resources/annotations.js` is built from a
small TypeScript entry with `bun build --format iife`, as `Web/` already builds
`Resources/reader.js`. Then one `locate` serves iPhone, Mac and the web. The
records (`annotation/<UUID>`, the Swift codec) do not change.
`Web/annotations.test.ts` keeps testing the built script.

### Spaced

Spaced can use it in two ways, and the choice is yours:

- **Cards from a passage.** A card made from a Reader or Arctic highlight
  keeps its source (the book or article, and the quote). Review can show the
  passage in its context, and the Reader or Arctic can show that a highlight
  has a card and open it. This needs layer 1 only.
- **Marks in a card.** Mark words of an answer for review. A quote anchor finds
  its words again after the card is edited, and CSS highlights paint over the
  worker's HTML without changing it.

## Order of work

1. Layers 1–3 in the package, from Arctic's code and with its fixtures (curly
   quotes, CJK, inline elements, a repeated phrase). The 0.x functions stay,
   so the Reader keeps working: version 0.4.
2. Arctic for the web on the package, then `annotations.js` built from it.
   Check Arctic's annotation tests on the built script.
3. Reader: `locate` when the offsets no longer match; one walk per chapter.
4. Spaced, once you choose.
5. Remove the offset-only functions: version 1.0.

## Not shared

- Colours. Reader has yellow, green, blue and magenta; Arctic has yellow,
  sage, rose and blue. A painter takes the app's names.
- The Reader's pagination anchors (spine items, `ContentAnchor`).
- Pen strokes (`marker-geometry.ts`) for now. They draw from rects, so Arctic
  could have them later.
- Storage and sync.
