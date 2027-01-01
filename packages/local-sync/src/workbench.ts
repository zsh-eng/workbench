import { defineSyncRegistry } from "./registry.js";

// Names and wire IDs are permanent. Schema keys identify tables or, for
// Arctic's opaque keys, the record format of the channel.
export const registry = defineSyncRegistry([
  {
    name: "@reader/library",
    namespace: "reader",
    files: true,
    schemas: {
      books: 1,
      readingCheckpoints: 1,
      readingSessions: 1,
      highlights: 1,
      readingSettings: 1,
      readingState: 1,
      notes: 1,
    },
  },
  {
    name: "@spaced/cards",
    namespace: "spaced",
    files: true,
    schemas: { operations: 1, reviewLogOperations: 1 },
  },
  {
    name: "@arctic/library",
    namespace: "arctic",
    files: false,
    schemas: { records: 1 },
  },
  {
    name: "@arctic/content",
    namespace: "arctic-content",
    files: true,
    schemas: { records: 1 },
  },
  {
    name: "@arctic/annotations",
    namespace: "arctic-annotations",
    files: false,
    schemas: { records: 1 },
  },
  {
    name: "@arctic/reading",
    namespace: "arctic-reading",
    files: false,
    schemas: { records: 1 },
  },
]);

export const reader = registry.get("@reader/library");
export const spaced = registry.get("@spaced/cards");
export const arctic = {
  library: registry.get("@arctic/library"),
  content: registry.get("@arctic/content"),
  annotations: registry.get("@arctic/annotations"),
  reading: registry.get("@arctic/reading"),
};
