// The command palette's model, as in classic Med: one list under a query.
// With no query the rows stand in sections; with a query they are one ranked
// list. A row can open another plugin's list in place (a scope).

/** A row. `Icon` is the icon set of the surface that draws it. */
export interface PaletteCommandItem<Icon extends string = string> {
  readonly id: string;
  readonly title: string;
  /** The section's label while the query is empty. */
  readonly group?: string;
  readonly icon?: Icon;
  readonly filePath?: string;
  readonly logo?: string;
  /** Quiet text at the row's end, such as a note's folder. */
  readonly aside?: string;
  /** Secondary line for a result whose title alone is ambiguous. */
  readonly detail?: string;
  /** A shortcut in the window’s shared key notation, such as "Mod+K". */
  readonly shortcut?: string;
  /** A second binding for this same action. */
  readonly alternate?: string;
  /** A key that only works in its own context, never run by the palette. */
  readonly reference?: boolean;
  /** More words that find the row. They do not show. */
  readonly keywords?: string;
  /** A scope row: the id of the plugin whose list it opens. */
  readonly opens?: string;
  /** Keep the palette open after running (for multi-step or confirmation rows). */
  readonly keepOpen?: boolean;
  readonly run?: () => void;
}

/** A list of rows. The first plugin is the palette's root; others are scopes. */
export interface PalettePlugin<Icon extends string = string> {
  readonly id: string;
  /** The dialog's name for a screen reader, such as "Commands". */
  readonly title: string;
  /** Names the list on screen, such as "Search commands…". */
  readonly placeholder: string;
  /** An alternate list that can answer the same query. */
  readonly scopeSwitch?: { label: string; next: string; hint: string };
  /** What a row is, plural, for "No notes match …". */
  readonly noun: string;
  items(): readonly PaletteCommandItem<Icon>[];
  /** Already filtered by the host, in its own ranking order. */
  load?(
    query: string,
    signal: AbortSignal,
    preview: (rows: readonly PaletteCommandItem<Icon>[]) => void,
  ): Promise<readonly PaletteCommandItem<Icon>[]>;
  /** Rows also found by typing, without filling the initial command list. */
  matches?(): readonly PaletteCommandItem<Icon>[];
}

export type MatchRange = readonly [start: number, end: number];

export interface PaletteRow<Item> {
  readonly item: Item;
  /** Where the query shows in the title, for bold. */
  readonly ranges?: readonly MatchRange[];
}

export interface PaletteSection<Item> {
  readonly group?: string;
  readonly rows: readonly PaletteRow<Item>[];
}

export interface PaletteResults<Item> {
  readonly sections: readonly PaletteSection<Item>[];
  /** The rows in the sections, in order. */
  readonly rows: readonly PaletteRow<Item>[];
  /** How many rows match; more than `rows.length` when the list stops at the limit. */
  readonly total: number;
}

/**
 * Where a query shows in a title: the query itself, else each of its words.
 * Undefined if it does not.
 */
export function matchRanges(text: string, query: string): MatchRange[] | undefined {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return undefined;
  const value = text.toLowerCase();
  const at = value.indexOf(wanted);
  if (at >= 0) return [[at, at + wanted.length]];
  const words = wanted.split(/\s+/);
  if (words.length < 2) return undefined;
  const found: [number, number][] = [];
  for (const word of words) {
    const index = value.indexOf(word);
    if (index < 0) return undefined;
    found.push([index, index + word.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

/** 0 is the best match. Undefined: the row does not match. */
function rank(item: PaletteCommandItem, wanted: string): number | undefined {
  const title = item.title.toLowerCase();
  const at = title.indexOf(wanted);
  if (at === 0) return 0;
  if (at > 0) return /[\s\-_/.(]/.test(title[at - 1]!) ? 1 : 2;
  const words = wanted.split(/\s+/);
  if (words.length > 1 && words.every((word) => title.includes(word))) return 3;
  const more = `${item.aside ?? ""} ${item.keywords ?? ""}`.toLowerCase();
  // "cmd o" should reach Open before other commands containing an O.
  if (more.includes(wanted)) return 4;
  if (words.every((word) => title.includes(word) || more.includes(word))) return 5;
  return undefined;
}

/**
 * The rows for a query, `limit` at most. No query: the items in their order,
 * in sections by `group`. A query: one list, the best match first, and items
 * of one rank in their order.
 */
export function searchPalette<Item extends PaletteCommandItem>(
  items: readonly Item[],
  query: string,
  limit = 50,
): PaletteResults<Item> {
  const wanted = query.trim().toLowerCase();
  if (!wanted) {
    const rows = items.slice(0, limit).map((item) => ({ item }));
    const sections: { group?: string; rows: PaletteRow<Item>[] }[] = [];
    for (const row of rows) {
      const last = sections.at(-1);
      if (last && last.group === row.item.group) last.rows.push(row);
      else sections.push({ group: row.item.group, rows: [row] });
    }
    return { sections, rows, total: items.length };
  }
  const ranked: { item: Item; rank: number }[] = [];
  for (const item of items) {
    const value = rank(item, wanted);
    if (value !== undefined) ranked.push({ item, rank: value });
  }
  // Array.prototype.sort is stable: items of one rank keep their order.
  ranked.sort((a, b) => a.rank - b.rank);
  const rows = ranked
    .slice(0, limit)
    .map(({ item }) => ({ item, ranges: matchRanges(item.title, query) }));
  return { sections: rows.length ? [{ rows }] : [], rows, total: ranked.length };
}
