import type { Edit } from "./records";
import type { Entry } from "./types";

// Both storage providers use the same durable draft and compare-and-swap
// contract. Folder edits never need to load the managed database.
export type Draft = {
  actor: string;
  token: string;
  order?: number;
  separate?: boolean;
  id: string;
  at: number;
  text: string;
  base: Entry;
  edits?: Edit[];
  // If the preceding checkpoint succeeds, the remainder starts there.
  // If it fails, edits still cover the entire draft from the old base.
  after?: { token: string; edits: Edit[] };
};
export function advanceDraft(draft: Draft, token: string, base: Entry): Draft {
  const edits = draft.after?.token === token ? draft.after.edits : undefined;
  return { ...draft, base, edits, after: undefined };
}

export class StaleFile extends Error {
  constructor() {
    super("A related file changed. Try again.");
  }
}
