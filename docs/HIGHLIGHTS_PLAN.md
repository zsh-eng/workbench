# Highlights: one pen for Reader, Arctic and Spaced

A proposal, 21 November 2026. Nothing here is built yet.

Each app keeps its own record of where a highlight is: the Reader's offsets in
an ebook chapter, Arctic's quotes in a web article. What they can share is how
a highlight is drawn and how it moves.

## What there is

**Reader.** All of the drawing is in the app, in `features/reader/marker/`:

- **Strokes** (`MarkerStrokes.tsx`, `marker-geometry.ts`): one stroke per
  highlight per line, a little longer than the words, with wavering edges,
  ends cut by the nib (chisel, bullet or fine), ink pooled where the tip
  landed and lifted, and felt streaks from a noise tile. The mark is a
  highlight, an underline or a strike. Strokes are plain elements under the
  text: a clip-path over two backgrounds, with no filter or blend mode, so a
  page turn stays cheap.
- **Motion.** A highlight made on the page is drawn on, line by line, left to
  right: 1.5 px per ms, at least 140 ms a line, the next line starting when
  this one is 80% done. A turned page shows its strokes at once, and so does
  reduced motion. Under a pointer, or with its tools open, the ink deepens.
- **Picker.** Paper → Highlights: the pens standing in a tray (`PenArt.tsx`)
  and each mark drawn as a specimen.
- **Pigment** (`paper/PaperMarks.tsx`, `pigment-renderer.ts`): on paper with
  grain, ink soaked into the sheet, in WebGL.

`packages/text-highlighter` holds the rest: wrapping `<mark>`s, offsets, and
hover and active classes across a highlight's pieces.

**Arctic** paints flat colour with the CSS Custom Highlight API, with
`<mark>` as the fallback. A tap is tested against the passages' rects, and
Show passage scrolls to one. There are no strokes and no motion.
The script exists twice, by hand: `Resources/annotations.js` for iPhone and
Mac, and `Browser/src/annotations.ts` for the web.

**Spaced** has no highlights. A cloze answer shows in bold.

## Proposal

Move the pen out of the Reader into `packages/text-highlighter`, as a part
that needs no React, so that Arctic's script can use it too. The pen takes
rectangles, not `<mark>`s: a highlight is `{ id, colour, rects }`, from
`mark.getClientRects()` in the Reader or `range.getClientRects()` in Arctic
and Spaced. That is all it needs to know, so each app keeps its own model.

1. **Shape**, plain functions: `marker-geometry.ts` as it is. Nibs, marks,
   the seeded outline, the ink's pool.
2. **Lines**: a highlight's rects as one run per line, in the container's
   px, allowing for a page scaled in the middle of a turn.
3. **Layer**: `createPen(container, { nib, mark, paper })`, with `draw`,
   `deepen` and `destroy`. It keeps strokes under the text, restyles only
   the ones that moved, makes the streak tile once for each paper colour, and
   draws again when the container resizes or fonts load.
4. **Motion**, in one place, each still under reduced motion:
   - **Draw on**, as now.
   - **Lift off** (new): a deleted highlight is wiped away, right to left and
     last line first, instead of vanishing.
   - **Retrace** (new): going to a highlight (Arctic's Show passage, or the
     Reader's jump from its Highlights list) draws it on again, so the eye finds it.
   - **Deepen**, as now.
5. **Taps**: `highlightAt(highlights, x, y)`, for Arctic and Spaced, which
   have no `<mark>` to click. The Reader keeps its marks and hover classes.
6. **React**: `<PenStrokes>` (today's `MarkerStrokes`) and `PenArt`, for a
   picker.

The credit to Highlighters (MIT), whose stroke the geometry follows, moves
with it.

### Reader

Nothing changes on the page. `MarkerStrokes` becomes a small wrapper that
reads the marks' rects and calls the package. Lift off and retrace come with
it. The pigment stays in the Reader, as part of its paper and page turn.

### Arctic

Strokes in its own reader view, on iPhone, Mac and the web, under the
article's text as in the Reader. A new highlight is drawn on, and Show passage
retraces it. It starts with one pen, the chisel highlight; the Reader's picker
can follow. On a website's own page, or Unwall's frame, the site's
backgrounds can cover a layer under the text, so those keep today's flat
colour.

`Resources/annotations.js` is built from TypeScript with
`bun build --format iife`, as `Web/` already builds `Resources/reader.js`. Then
iPhone, Mac and the web share the pen, and the hand-kept second copy goes.

### Spaced

When you show the answer, its bold words are drawn on with the pen: the key
words of an answer, and a cloze's hidden words. In the 19 September backup,
813 of 8,299 cards have bold in their answer, and 20 are cloze. Other cards
look as they do now. Bold that is not the point of the answer would get a
stroke too, so this needs a look through some real cards first.

## Order of work

1. The pen in the package, with tests for the shape and the lines, and the
   Reader's strokes compared before and after on the Highlights specimen.
2. The Reader on the package.
3. Arctic's reader view, and `annotations.js` built from TypeScript.
4. Spaced, if you want it.

## Not shared

- Where a highlight is: each app's own model and storage.
- Colours. Each app passes its own inks.
- The Reader's pigment on grain paper.
