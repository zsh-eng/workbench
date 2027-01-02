export interface SearchEntry {
  id: string;
  path: string;
  text: string;
  updatedAt: number;
}
export interface SearchOptions {
  mode?: "open" | "search";
  limit?: number;
}

/** UTF-16 offsets, half-open, compatible with CodeMirror. */
export interface Span {
  from: number;
  to: number;
}
export interface SearchHit extends Span {
  id: string;
  path: string;
  title: string;
  score: number;
  field: "path" | "title" | "tag" | "body";
  /** 1-based. Name-only matches open the start of the note. */
  line: number;
  snippet: string;
  /** Snippet-relative. For text hits the first mark starts at the editor target. */
  highlights: Span[];
}
export interface NoteMetadata {
  bodyTags?: string[];
  title: string;
  aliases: string[];
  tags: string[];
  headings: (Span & { title: string; level: number; line: number })[];
}
export interface NoteLink extends Span {
  destination: string;
  fragment: string;
  alias: string;
  syntax: "wiki" | "markdown";
  embed: boolean;
  line: number;
}
export interface Resolution {
  targetId: string | null;
  reason: "ambiguous" | "missing" | "outside-vault" | null;
}
export interface LinkHit extends NoteLink, Resolution {
  sourceId: string;
  sourcePath: string;
}
