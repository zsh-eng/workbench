import { reconcileText } from "@workbench/markdown-editor/reconcile";
import { type Edit, incomingEdits, newNote, openNote } from "../src/vault/records";
import { Problem } from "./hub-db";

// Keep the match's context intact, including the IDs of surviving characters.
// Diff only this passage so an identical line elsewhere cannot be deleted.
export async function patchEdits(
  index: number,
  before: string,
  after: string,
  actor: string,
): Promise<Edit[]> {
  let start = 0,
    fromEnd = before.length,
    toEnd = after.length;
  while (start < fromEnd && before[start] === after[start]) start++;
  if (/[\udc00-\udfff]/.test(before[start] ?? "")) start--;
  while (fromEnd > start && toEnd > start && before[fromEnd - 1] === after[toEnd - 1]) {
    fromEnd--;
    toEnd--;
  }
  if (/[\udc00-\udfff]/.test(before[fromEnd] ?? "")) {
    fromEnd++;
    toEnd++;
  }

  const base = index + start;
  if (fromEnd === start || toEnd === start) return [[base, index + fromEnd, base, index + toEnd]];

  // Use a disposable document to get Loro's UTF-16 offsets without
  // importing its IDs into the live note. Even a long passage can contain
  // just two tiny changes around a shared paragraph.
  const match = newNote("match.md", before.slice(start, fromEnd), actor);
  const text = after.slice(start, toEnd);
  const scratch = await openNote(match);
  try {
    try {
      // Refinement coalesces nearby changes across short retained runs.
      // In XabcY → ZabcW that would orphan a concurrent insertion in abc.
      reconcileText(scratch.text, match.text, text);
    } catch {
      throw new Problem(
        400,
        "Could not compare these passages. Try a shorter --find and --replace.",
      );
    }
    const snapshot = Buffer.from(scratch.doc.export({ mode: "snapshot" })).toString("base64");
    const edits = await incomingEdits(match, { ...match, text, snapshot });
    if (!edits?.length) throw new Problem(400, "Could not determine the change within the match.");
    return edits.map(([a, b, c, d]) => [base + a, base + b, base + c, base + d]);
  } finally {
    scratch.close();
  }
}
