import { z } from "zod/mini";

export const states = ["New", "Learning", "Review", "Relearning"] as const;
export const ratings = ["Manual", "Easy", "Good", "Hard", "Again"] as const;

export const cardOperationSchema = z.looseObject({
  type: z.literal("card"),
  payload: z.object({
    id: z.string(),
    createdAt: z.optional(z.number()),
    // card variables
    due: z.coerce.date(),
    stability: z.number(),
    difficulty: z.number(),
    elapsed_days: z.number(),
    scheduled_days: z.number(),
    learning_steps: z._default(z.int().check(z.nonnegative()), 0),
    reps: z.number(),
    lapses: z.number(),
    state: z.enum(states),
    last_review: z.nullable(z.coerce.date()),
  }),
  timestamp: z.number(),
});

export type CardOperation = z.infer<typeof cardOperationSchema>;

export const reviewLogOperationSchema = z.looseObject({
  type: z.literal("reviewLog"),
  payload: z.object({
    id: z.string(),
    cardId: z.string(),

    grade: z.enum(ratings),
    state: z.enum(states),

    due: z.coerce.date(),
    stability: z.number(),
    difficulty: z.number(),
    elapsed_days: z.number(),
    last_elapsed_days: z.number(),
    scheduled_days: z.number(),
    learning_steps: z._default(z.int().check(z.nonnegative()), 0),
    review: z.coerce.date(),
    duration: z.number(),

    createdAt: z.coerce.date(),
  }),
  timestamp: z.number(),
});

export type ReviewLogOperation = z.infer<typeof reviewLogOperationSchema>;

export const reviewLogDeletedOperationSchema = z.looseObject({
  type: z.literal("reviewLogDeleted"),
  payload: z.object({
    reviewLogId: z.string(),
    deleted: z.boolean(),
  }),
  timestamp: z.number(),
});

export type ReviewLogDeletedOperation = z.infer<typeof reviewLogDeletedOperationSchema>;

export const cardContentOperationSchema = z.looseObject({
  type: z.literal("cardContent"),
  payload: z.object({
    cardId: z.string(),
    front: z.string(),
    back: z.string(),
  }),
  timestamp: z.number(),
});

export type CardContentOperation = z.infer<typeof cardContentOperationSchema>;

export const cardDeletedOperationSchema = z.looseObject({
  type: z.literal("cardDeleted"),
  payload: z.object({
    cardId: z.string(),
    deleted: z.boolean(),
  }),
  timestamp: z.number(),
});

export type CardDeletedOperation = z.infer<typeof cardDeletedOperationSchema>;

export const cardBookmarkedOperationSchema = z.looseObject({
  type: z.literal("cardBookmarked"),
  payload: z.object({
    cardId: z.string(),
    bookmarked: z.boolean(),
  }),
  timestamp: z.number(),
});

export type CardBookmarkedOperation = z.infer<typeof cardBookmarkedOperationSchema>;

export const cardSuspendedOperationSchema = z.looseObject({
  type: z.literal("cardSuspended"),
  payload: z.object({
    cardId: z.string(),
    suspended: z.coerce.date(),
  }),
  timestamp: z.number(),
});

export type CardSuspendedOperation = z.infer<typeof cardSuspendedOperationSchema>;

export const cardMetadataOperationSchema = z.looseObject({
  type: z.literal("cardMetadata"),
  payload: z.object({
    cardId: z.string(),
    noteId: z.string(),
    siblingTag: z.string(),
  }),
  timestamp: z.number(),
});

export type CardMetadataOperation = z.infer<typeof cardMetadataOperationSchema>;

export const deckOperationSchema = z.looseObject({
  type: z.literal("deck"),
  payload: z.object({
    id: z.string(),
    name: z.string(),
    deleted: z.boolean(),
    description: z.string(),
    paused: z.optional(z.boolean()),
  }),
  timestamp: z.number(),
});

export type DeckOperation = z.infer<typeof deckOperationSchema>;

export const updateDeckCardOperationSchema = z.looseObject({
  type: z.literal("updateDeckCard"),
  payload: z.object({
    deckId: z.string(),
    cardId: z.string(),
    present: z.boolean(),
  }),
  timestamp: z.number(),
});

export type UpdateDeckCardOperation = z.infer<typeof updateDeckCardOperationSchema>;

export const operationSchema = z.discriminatedUnion("type", [
  cardOperationSchema,
  cardContentOperationSchema,
  cardDeletedOperationSchema,
  cardBookmarkedOperationSchema,
  cardSuspendedOperationSchema,
  cardMetadataOperationSchema,
  deckOperationSchema,
  updateDeckCardOperationSchema,
  reviewLogOperationSchema,
  reviewLogDeletedOperationSchema,
]);
export type Operation = z.infer<typeof operationSchema>;
