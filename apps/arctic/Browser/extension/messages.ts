/// <reference types="chrome" />
import type { Annotation } from "../src/annotations";
import type { Position } from "../src/place";

import type { Decision, Outcome } from "../src/typography/ReadingDecisions";

export type ShelfState = Decision & { queuePosition: number };
export type Request =
  | { op: "outcome"; status: Outcome; expected: Outcome; restoreRank?: number }
  | { op: "favourite"; kept: boolean }
  | { op: "queue"; queued: boolean }
  | { op: "read" }
  | { op: "local" }
  | { op: "save"; html: string }
  | { op: "mark"; item: Annotation }
  | { op: "edit"; id: string; previousNote: string; fields: Partial<Annotation> }
  | { op: "time"; key: string; value: string }
  | { op: "position"; position: Position }
  | { op: "frame"; token: string; passage?: string }
  | { op: "reader" }
  | { op: "clear" };

export type Snapshot = {
  shelf: ShelfState;
  // Only returned with an outcome edit, from the serialized store before that edit.
  previousRank?: number;
  title: string;
  byline?: string;
  body: string;
  marks: Annotation[];
  position?: Position;
};
// One isolated script per publisher tab or Study frame. Only a position
// this script has seen can advance its clock. Stamp the scroll itself,
// before debounce or message delivery can reorder it with a newer read.
let observed = 0;
export function scrollTime() {
  observed = Math.max(Date.now(), observed + 1);
  return observed;
}

let lease: string | undefined;
export function attach(value: string) {
  lease = value;
}
export function revoked(value: string) {
  return lease === value;
}
export async function send(url: string, request: Request): Promise<Snapshot | null> {
  const response = await chrome.runtime.sendMessage({ target: "worker", url, request, lease });
  if (response.error) throw new Error(response.error);
  lease ??= response.lease;
  const value: Snapshot | null = response.value;
  if (value?.position) observed = Math.max(observed, value.position.savedAt);
  return value;
}
