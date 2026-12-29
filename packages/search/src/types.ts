export interface SearchPassage {
  id: string;
  text: string;
  /** Start in the caller's canonical source, in UTF-16 code units. Defaults to 0. */
  offset?: number;
}

export interface SearchDocument {
  id: string;
  revision?: string;
  title?: string;
  author?: string;
  passages: readonly SearchPassage[];
}

export type SearchField = "title" | "author" | "body";
export interface SearchOptions {
  /** Words and substring parse AND clauses and quotes. Literal uses one clause. */
  mode?: "words" | "substring" | "literal";
  caseSensitive?: boolean;
  documentId?: string;
  /** Body only, within documentId. Both passage IDs inclusive. The last
   * passage ends at a local, exclusive UTF-16 offset. Unknown bounds fail closed. */
  window?: { first: string; last: string; end: number };
  /** Set false inside a book or article to omit metadata. Defaults to true. */
  metadata?: boolean;
  order?: "rank" | "source";
  /** Maximum number of groups. Defaults to 50. */
  limit?: number;
  /** Maximum hits returned in each group. Defaults to 3. */
  perDocument?: number;
  /** Override the preview limit only for expanded groups. */
  expanded?: ReadonlyMap<string, number>;
  /** Choose at most one excerpt per passage, keeping full counts. */
  distinctPassages?: boolean;
}

export interface SearchRange {
  start: number;
  end: number;
}

/** All ranges are half-open, using the original source's UTF-16 offsets. */
export interface SearchHit extends SearchRange {
  field: SearchField;
  /** Empty for title and author. */
  passageId: string;
  /** Verbatim source slice, without added ellipses or markup. */
  snippet: string;
  snippetStart: number;
  /** Matches of all clauses visible in this snippet. Subtract snippetStart to render. */
  ranges: SearchRange[];
}

export interface SearchGroup {
  id: string;
  revision?: string;
  total: number;
  /** Number of matching passages before limits, when distinctPassages is set. */
  passageCount?: number;
  score: number;
  hits: SearchHit[];
}

export interface SearchResults {
  /** The library retried an unquoted query as a substring. */
  partial?: boolean;
  /** Occurrences of the first clause in passages matching every clause, before limits. */
  total: number;
  matchedDocuments: number;
  groups: SearchGroup[];
}

export interface SearchStats {
  documents: number;
  passages: number;
  characters: number;
  tokens: number;
  /** Exact byte lengths of the index arrays. Excludes strings and JS objects. */
  indexBytes: number;
}
