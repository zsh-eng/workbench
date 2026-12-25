export const readerCheckpointKeys = {
  currentDevice: (bookId: string) => ["readingCheckpoint", "currentDevice", bookId] as const,
  book: (bookId: string) => ["readingCheckpoints", "book", bookId] as const,
};
