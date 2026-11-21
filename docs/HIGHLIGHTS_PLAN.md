# Highlights: one pen for Reader and Arctic

Planned and built 21 November 2026: the pen, the Reader on it, and Arctic.

Each app keeps its own record of where a highlight is: the Reader's offsets in
an ebook chapter, Arctic's quotes in a web article. What they share is how a
highlight is drawn and how it moves.

## The pen

`@zsh-eng/text-highlighter/pen` (`packages/text-highlighter/src/pen/`, no
React) draws a highlight as a highlighter's strokes. A highlight is
`{ id, colour, band?, rects, deep? }`: `rects` from `mark.getClientRects()` in
the Reader, or `range.getClientRects()` in Arctic. That is all it knows.

- **Strokes** (`geometry.ts`, `grain.ts`, `lines.ts`): one per highlight per
  line, a little longer than the words, with wavering edges, ends cut by the
  nib (chisel, bullet or fine), ink pooled where the tip landed and lifted,
  and felt streaks from a noise tile in the paper's colour. The mark is a
  highlight, an underline or a strike. Each stroke is a clip-path over two
  backgrounds, with no filter or blend mode, so a page turn stays cheap. The
  stroke follows Highlighters (MIT).
- **Layer** (`pen.ts`): `createPen(layer)`, with `draw(highlights, { nib,
mark, paper, animate })`, `retrace(id, delay)` and `destroy()`. It
  restyles only the strokes that moved, and measures against its own layer.
- **Motion** (`motion.ts`), none under reduced motion:
  - **Draw on**: a new highlight, line by line, left to right: 1.5 px per ms,
    at least 140 ms a line, the next line starting when this one is 80% done.
  - **Lift off**: a deleted highlight is wiped away, right to left and last
    line first, twice as fast.
  - **Retrace**: a highlight gone to is drawn on again, so the eye finds it.
  - **Deepen**: `deep` sets `data-deep` on the ink, for the app's CSS.

## Reader (built)

`marker/MarkerStrokes.tsx` reads the page's marks and hands their boxes to
the pen; it decides when to animate (not after a page turn) and redraws on
theme, size and font changes. A highlight gone to from Notes, or from the
Highlights page, is retraced once its page shows (`marker/retrace.ts`).

The strokes are the same as before, pixel for pixel, for every nib and mark,
except inside a box with a border, such as the large specimen in Paper →
Highlights: the old code measured from the border's outside edge, so its
strokes sat 1 px low and right. Reading pages have no border.

Staying in the Reader: the pigment on grain paper (`paper/PaperMarks.tsx`),
part of its paper and page turn, and the pen picker (`PenArt.tsx`) until
another app has one.

## Arctic (built)

`apps/arctic/Web/` holds Arctic's one copy of both halves, for the phone and
Mac and for the web app: `anchor.ts` finds a quote's passage, and `ink.ts`
draws passages with the pen (a chisel highlight) and redraws them when the
text reflows, the fonts load or the theme changes. `Web/annotations.ts`, the
iPhone and Mac script, is built to `Resources/annotations.js` with
`bun build --format iife`; the web app imports `@workbench/arctic-web/anchor`
and `/ink`, so its hand-kept copy is gone.

- In Reader a new passage is drawn on, a removed one lifted off, and Show
  passage retraces it once Notes has closed. The passage whose toolbar is
  open, or that was gone to, deepens.
- On a light page a stroke's ink is a little stronger than a flat
  highlight's, since its streaks let paper through.
- A website's own page, Unwall's frame, and code and tables in Reader keep
  flat colour (CSS Custom Highlights): a page's backgrounds could cover a
  stroke, and code and tables scroll sideways.
- The phone's debug render state counts strokes and flat paint alike
  (`arcticAnnotations.painted()`).

## Spaced

Nothing for now. Drawing over an answer's bold words was considered and
turned down on 21 November: bold should not get highlights.

## Not shared

- Where a highlight is: each app's own model and storage.
- Colours. Each app passes its own inks.
