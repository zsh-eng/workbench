import { Card } from "ts-fsrs";

export type CardWithMetadata = Card & {
  id: string;
  front: string;
  back: string;

  deleted: boolean;
  bookmarked: boolean;
  suspended?: Date;

  // Sibling grouping (for cloze/reverse cards from the same source note)
  noteId?: string;
  siblingTag?: string;

  // CRDT metadata
  cardLastModified: number;
  cardContentLastModified: number;
  cardDeletedLastModified: number;
  cardBookmarkedLastModified: number;
  cardSuspendedLastModified: number;
  cardMetadataLastModified: number;

  createdAt: number;
};

export type Deck = {
  paused?: boolean;
  id: string;
  name: string;
  description: string;
  deleted: boolean;
  lastModified: number;
};

// Workbench reserves this ID prefix at creation. See sync-backup/src/spaced-apply.ts.
export function isAiGenerated(id: string) {
  return id.startsWith("wb-ai-v1-");
}
