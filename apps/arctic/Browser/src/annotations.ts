import { find, textOf, type Quote } from "@workbench/arctic-web/anchor";
import {
  COLOURS,
  inkable,
  type Colour,
  type Passage,
} from "@workbench/arctic-web/ink";
import type { RecordStorage } from "./sync/storage";
import { encodeSorted, fromSwift, toSwift } from "./sync/swift";
import type { Session } from "./sync/session";

export { quoteOf } from "@workbench/arctic-web/anchor";
export { COLOURS, type Colour, type Quote };

/**
 * Highlights and notes, as Arctic on iPhone stores them (AnnotationStore.swift):
 * `annotation/<UUID>` in `arctic-annotations`. A quote finds its passage by
 * text and context, so it survives a different copy of the article; `start`
 * is only a hint. A note without a quote belongs to the whole article. A
 * removed passage keeps its record with `deletedAt`, so sync cannot revive it.
 */
export type Annotation = {
  id: string;
  articleURL: string;
  quote?: Quote;
  note: string;
  isHighlighted: boolean;
  colour?: Colour;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
};

/** Every passage and note in the account that is not removed. */
export function readAnnotations(storage: RecordStorage): Annotation[] {
  const annotations: Annotation[] = [];
  for (const key of storage.keys()) {
    if (!key.startsWith("annotation/")) continue;
    const item = readAnnotation(storage, key);
    if (item) annotations.push(item);
  }
  return annotations;
}

export function readAnnotation(
  storage: RecordStorage,
  key: string,
): Annotation | undefined {
  const view = storage.view(key);
  if (!view || view.isDeleted) return undefined;
  try {
    const value = JSON.parse(view.value);
    const createdAt = fromSwift(value.createdAt);
    if (typeof value.articleURL !== "string" || createdAt === undefined)
      return undefined;
    if (value.deletedAt !== undefined) return undefined;
    const quote = value.quote;
    return {
      id: String(value.id ?? key.slice("annotation/".length)),
      articleURL: value.articleURL,
      quote:
        quote && typeof quote.exact === "string"
          ? {
              exact: quote.exact,
              prefix: String(quote.prefix ?? ""),
              suffix: String(quote.suffix ?? ""),
              start: Number(quote.start) || 0,
            }
          : undefined,
      note: typeof value.note === "string" ? value.note : "",
      isHighlighted: value.isHighlighted === true,
      colour: COLOURS.includes(value.colour) ? value.colour : undefined,
      createdAt,
      updatedAt: fromSwift(value.updatedAt) ?? createdAt,
    };
  } catch {
    /* A damaged record is skipped; the others still show. */
  }
}

export function newAnnotation(
  articleURL: string,
  fields: Partial<Annotation>,
): Annotation {
  const now = Date.now();
  return {
    id: crypto.randomUUID().toUpperCase(),
    articleURL,
    note: "",
    isHighlighted: true,
    colour: "yellow",
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

/** Writes the whole record, with Swift's sorted keys and reference dates. */
export async function saveAnnotation(session: Session, annotation: Annotation) {
  const { quote, colour, deletedAt } = annotation;
  await session.annotations.write([
    {
      key: `annotation/${annotation.id}`,
      value: encodeSorted({
        articleURL: annotation.articleURL,
        ...(colour ? { colour } : {}),
        createdAt: toSwift(annotation.createdAt),
        ...(deletedAt ? { deletedAt: toSwift(deletedAt) } : {}),
        id: annotation.id,
        isHighlighted: annotation.isHighlighted,
        note: annotation.note,
        ...(quote ? { quote } : {}),
        updatedAt: toSwift(annotation.updatedAt),
      }),
    },
  ]);
  session.syncSoon();
}

export function editAnnotation(
  session: Session,
  annotation: Annotation,
  fields: Partial<Annotation>,
) {
  return saveAnnotation(session, {
    ...annotation,
    ...fields,
    updatedAt: Date.now(),
  });
}

/** Finds each quote in the root. Missing ones are not in the map. */
export function resolve(root: Element, annotations: Annotation[]) {
  const content = textOf(root);
  const ranges = new Map<string, Range>();
  for (const annotation of annotations) {
    if (!annotation.quote) continue;
    const range = find(root, content, annotation.quote);
    if (range) ranges.set(annotation.id, range);
  }
  return ranges;
}

/** The highlighted passages a pen draws: those outside code and tables. */
export function inkPassages(
  annotations: Annotation[],
  ranges: Map<string, Range>,
  includeFlat = false,
): Passage[] {
  return annotations.flatMap((item) => {
    const range = ranges.get(item.id);
    return item.isHighlighted && range && (includeFlat || inkable(range))
      ? [{ id: item.id, colour: item.colour ?? "yellow", range }]
      : [];
  });
}

/**
 * Paints what the pen does not draw with the CSS Custom Highlight API; the DOM
 * is unchanged. That is highlights in code and tables, and a focused passage
 * the pen has no strokes for, such as one that has only a note.
 */
export function paintFlat(
  annotations: Annotation[],
  ranges: Map<string, Range>,
  focus?: string,
) {
  if (!("highlights" in CSS)) return;
  const flat = (item: Annotation) => {
    const range = ranges.get(item.id);
    return range && !(item.isHighlighted && inkable(range)) ? range : undefined;
  };
  for (const colour of COLOURS) {
    const painted = annotations
      .filter(
        (item) => item.isHighlighted && (item.colour ?? "yellow") === colour,
      )
      .flatMap((item) => flat(item) ?? []);
    if (painted.length)
      CSS.highlights.set(`arctic-${colour}`, new Highlight(...painted));
    else CSS.highlights.delete(`arctic-${colour}`);
  }
  const item = focus && annotations.find((each) => each.id === focus);
  const focused = item ? flat(item) : undefined;
  if (focused) CSS.highlights.set("arctic-focus", new Highlight(focused));
  else CSS.highlights.delete("arctic-focus");
}

export function clearPaint() {
  if (!("highlights" in CSS)) return;
  for (const colour of COLOURS) CSS.highlights.delete(`arctic-${colour}`);
  CSS.highlights.delete("arctic-focus");
}

/** The passage under a point; the last painted wins an overlap. */
export function passageAt(ranges: Map<string, Range>, x: number, y: number) {
  for (const [id, range] of [...ranges].reverse())
    for (const rect of range.getClientRects())
      if (
        x >= rect.left &&
        x <= rect.right &&
        y >= rect.top &&
        y <= rect.bottom
      )
        return id;
  return undefined;
}
