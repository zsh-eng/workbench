import { z } from "zod";
import { createReplyBox, retryId, type ReplyBox, type ReplyDraft } from "@/v2/behaviors/reply-box";
import { createTokenInputState, serializeTokenInput } from "@/v2/behaviors/token-input";

// The reader may have different unfinished messages in two windows of the
// same thread. Keep each copy for the lifetime of its own tab, across reloads.
const prefix = "med:v2:reply:";
const token = z.object({
  kind: z.enum(["file", "note", "command", "quote", "branch", "review", "comment"]),
  id: z.string(),
  label: z.string(),
  value: z.string(),
  meta: z.string().optional(),
});
const record = z.object({
  draftText: z.string(),
  segments: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), text: z.string() }),
      z.object({ type: z.literal("token"), token }),
    ]),
  ),
  nextTokenSeq: z.number().int().positive(),
  retryId: z.string().uuid().optional(),
  error: z.string().optional(),
});

function copy(draft: ReplyDraft) {
  const { draftText, segments, nextTokenSeq } = draft.input;
  // No edit history or transient selection in storage.
  return { draftText, segments, nextTokenSeq, error: draft.error, retryId: retryId(draft) };
}
function recover(raw: unknown): ReplyDraft[] {
  const parsed = record.safeParse(raw);
  if (!parsed.success) return [];
  const { draftText, segments, nextTokenSeq, retryId, error } = parsed.data;
  if (!draftText && !segments.length) return [];
  const input = { ...createTokenInputState(), draftText, segments, nextTokenSeq };
  return [
    {
      input,
      error,
      retry: retryId ? { id: retryId, payload: serializeTokenInput(input) } : undefined,
    },
  ];
}

function tab() {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

export function createReplyDrafts(storage: Storage | null = tab()) {
  const boxes = new Map<string, ReplyBox>();
  const listeners = new Set<() => void>();
  let threads = new Set<string>();
  try {
    for (let i = 0; storage && i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) threads.add(key.slice(prefix.length));
    }
  } catch {
    /* A private window can deny even the key list. */
  }
  function mark(thread: string, present: boolean) {
    if (threads.has(thread) === present) return;
    threads = new Set(threads);
    if (present) threads.add(thread);
    else threads.delete(thread);
    for (const fn of listeners) fn();
  }
  return {
    threads: (): ReadonlySet<string> => threads,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    open(thread: string) {
      const key = prefix + thread;
      return (
        boxes.get(thread) ??
        createReplyBox(thread, boxes, {
          read() {
            try {
              const contents: unknown = JSON.parse(storage?.getItem(key) ?? "null");
              if (Array.isArray(contents)) return contents.flatMap(recover);
            } catch {
              /* A broken entry must not block opening the thread. */
            }
            return [];
          },
          write(drafts) {
            mark(thread, drafts.length > 0);
            if (!storage) return !drafts.length;
            try {
              if (drafts.length) storage.setItem(key, JSON.stringify(drafts.map(copy)));
              else storage.removeItem(key);
              return true;
            } catch {
              return false;
            }
          },
        })
      );
    },
  };
}

export type ReplyDrafts = ReturnType<typeof createReplyDrafts>;
