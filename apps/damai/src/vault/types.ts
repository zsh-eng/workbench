// Portable record. Only edited notes carry a Loro snapshot. Binary
// attachments are immutable, addressed separately by their SHA-256.
export type Stamp = { n: number; actor: string };
export type Entry = {
  id: string;
  path: string;
  kind: "note" | "asset";
  text: string;
  createdAt: number;
  updatedAt: number;
  nameAt: Stamp;
  trashAt: Stamp;
  deleted: boolean;
  editedAt: Stamp;
  snapshot?: string;
  encoding?: { bom: boolean; eol: "lf" | "crlf" | "cr"; endings?: string };
  asset?: { digest: string; type: string; size: number };
};

export type Changes = { items: Entry[]; cursor: number; more: boolean };
export type Hub = {
  hosted?: { slug: string; userId: string };
  // A stable random identifier for a local hub. Never reuse the high-water
  // mark or pending uploads across a different hub or a replaced database.
  id: string;
  label: string;
};
export type AgentCommand = {
  id: string;
  args?: Record<string, string | number | boolean>;
};
