/** The parts of the app with unshipped ideas to compare, each on its own page. */
const TOPICS = [
  // Add a new topic at the end, with `added` set to the day it first appears.
  { id: "reader", label: "Reader", added: "2026-10-11" },
  { id: "search", label: "Reader search", added: "2026-10-18" },
  { id: "covers", label: "Living covers", added: "2026-10-25" },
  { id: "paper", label: "Paper", added: "2026-10-25" },
  { id: "reviews", label: "Reviews", added: "2026-11-22" },
] as const;

/**
 * Newest first, for the tabs; Design ideas opens on the first. Topics added
 * on the same day keep the later one first.
 */
export const IDEA_TOPICS = [...TOPICS]
  .reverse()
  .sort((a, b) => b.added.localeCompare(a.added));

export type IdeaTopic = (typeof TOPICS)[number]["id"];

export function isIdeaTopic(value: string | undefined): value is IdeaTopic {
  return IDEA_TOPICS.some((topic) => topic.id === value);
}
