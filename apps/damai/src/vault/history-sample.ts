import type { NotesBackend } from "./backend";
import { historyExamples } from "./history-examples";
import { examples, sampleInterval } from "./sample";

import type { Entry } from "./types";

// A moved page can be replaced by an identical import. Older Fieldwork
// libraries have random IDs, but the original pages were all created by one
// actor at fixed intervals. Check a sibling before showing invented edits.
function originalPage(vault: NotesBackend, entry: Entry) {
  const index = examples.findIndex(([path, body]) => path === entry.path && body === entry.text);
  if (index < 0) return false;
  if (!vault.entries.size) return entry.editedAt.actor === vault.actor;
  if (vault.byPath(entry.path)?.id !== entry.id) return false;
  return examples.some(([path], i) => {
    if (i === index) return false;
    const peer = vault.byPath(path);
    return (
      peer?.createdAt === entry.createdAt + (index - i) * sampleInterval &&
      peer.editedAt.actor === entry.editedAt.actor
    );
  });
}

// Never persist these drafts or mix them with actual changes.
export function sampleDrafts(vault: NotesBackend, entry: Entry): string[] {
  if (
    vault.key !== "sample" ||
    entry.kind !== "note" ||
    entry.deleted ||
    entry.snapshot !== undefined ||
    entry.encoding ||
    entry.editedAt.n !== 1 ||
    entry.nameAt.n !== 1 ||
    entry.trashAt.n !== 1 ||
    entry.createdAt !== entry.updatedAt
  )
    return [];

  const example = historyExamples.find(({ path }) => path === entry.path);
  return example && example.edits && originalPage(vault, entry) ? example.drafts(entry.text) : [];
}

// A few short writing sessions ending at the seed date. These labels live
// only in the sample viewer. They never become note or Loro timestamps.
export function exampleTime(createdAt: number, stepsBack: number) {
  const gaps = [4, 7, 3, 11, 6, 2, 13, 8];
  const days = Math.floor(stepsBack / gaps.length);
  let minutes = days * 1440;
  for (let i = 0; i < stepsBack % gaps.length; i++) minutes += gaps[i];
  return createdAt - minutes * 60_000;
}
