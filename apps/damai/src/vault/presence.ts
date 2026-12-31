import type { OpId } from "loro-crdt/web";
import { openNote } from "./records";
import type { Entry } from "./types";

// An endpoint at the end of a range follows its last character. Anchoring
// it to the start of the next word would swallow a concurrent insertion.
type Endpoint = { cursor: string; after: boolean };
export type Anchors = {
  frontiers: OpId[];
  anchor: Endpoint;
  head: Endpoint;
};
export type PresenceView = {
  session: string;
  label: string;
  file: string;
  seq: number;
  kind: "edit" | "cursor";
  expiresAt: number;
  selection: Anchors;
};
export type PresenceSnapshot = { version: string; agents: PresenceView[]; now: number };

type Writing = Awaited<ReturnType<typeof openNote>>;
const insidePair = (text: string, offset: number) => /[\udc00-\udfff]/.test(text[offset] ?? "");

export async function encodeSelection(
  entry: Entry,
  anchor: number,
  head: number,
): Promise<Anchors> {
  for (const n of [anchor, head])
    if (!Number.isSafeInteger(n) || n < 0 || n > entry.text.length || insidePair(entry.text, n))
      throw Error("Invalid selection boundary.");
  const writing = await openNote(entry);
  try {
    const endpoint = (offset: number, atEnd: boolean): Endpoint => {
      const after = offset > 0 && atEnd;
      if (after) {
        offset--;
        if (insidePair(entry.text, offset)) offset--;
      }
      const cursor = writing.text.getCursor(offset);
      if (!cursor) throw Error("Cannot anchor selection.");
      try {
        return { cursor: btoa(String.fromCharCode(...cursor.encode())), after };
      } finally {
        cursor.free();
      }
    };
    const start = endpoint(anchor, anchor >= head);
    return {
      frontiers: writing.doc.frontiers(),
      anchor: start,
      head: head === anchor ? start : endpoint(head, head > anchor),
    };
  } finally {
    writing.close();
  }
}

// Validate inclusion before resolving. An unrelated branch may have exactly
// the same plaintext, yet its character IDs can refer to different passages.
export function resolveSelection(writing: Writing, source: string, selection: Anchors) {
  if (writing.doc.cmpWithFrontiers(selection.frontiers) < 0) return;
  let forward = false;
  const position = ({ cursor: value, after }: Endpoint) => {
    const cursor = writing.decodeCursor(value);
    try {
      if (cursor.containerId() !== writing.text.id) return;
      // A position before a specific first character follows it on prepend.
      // Offset zero in an empty note has no character to follow.
      if (!after && cursor.pos()) forward = true;
      const pos = writing.doc.getCursorPos(cursor);
      if (!pos) return;
      const { offset, update } = pos;
      update?.free();
      if (
        !Number.isInteger(offset) ||
        offset < 0 ||
        offset > source.length ||
        insidePair(source, offset)
      )
        return;
      // Deleted character. Loro located its former boundary already.
      if (!after || update || offset === source.length) return offset;
      return offset + (source.codePointAt(offset)! > 0xffff ? 2 : 1);
    } finally {
      cursor.free();
    }
  };
  const anchor = position(selection.anchor);
  const same =
    selection.anchor.cursor === selection.head.cursor &&
    selection.head.after === selection.anchor.after;
  const head = same ? anchor : position(selection.head);
  if (anchor !== undefined && head !== undefined) return { anchor, head, forward: same && forward };
}
