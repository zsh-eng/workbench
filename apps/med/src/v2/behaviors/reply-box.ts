import {
  createTokenInputState,
  tokenInputReducer,
  serializeTokenInput,
  type TokenInputAction,
  type TokenInputState,
} from "@/v2/behaviors/token-input";

type Payload = ReturnType<typeof serializeTokenInput>;
export type SendReply = (message: Payload, id: string) => void | Promise<void | { failed: string }>;
interface Draft {
  input: TokenInputState;
  retry?: { id: string; payload: Payload };
  error?: string;
}
interface Snapshot {
  active: Draft;
  saved: readonly Draft[];
  sending: number;
}

// Compare what the inbox receives. Typing and undoing an edit, adding
// trailing space, or recreating a chip need not change that message.
function sameMessage(a: Payload, b: Payload) {
  return (
    a.text === b.text &&
    a.tokens.length === b.tokens.length &&
    a.tokens.every(
      ({ label, value }, i) => label === b.tokens[i]!.label && value === b.tokens[i]!.value,
    )
  );
}

const empty = (draft: Draft) => !draft.input.draftText && !draft.input.segments.length;
export interface ReplyBox {
  read(): Snapshot;
  subscribe(notify: () => void): () => void;
  dispatch(action: TokenInputAction): void;
  swap(): void;
  send(deliver: SendReply): Promise<void>;
}
export type ReplyDrafts = Map<string, ReplyBox>;

/** The window keeps a box only while there is something in it or a send
 * is awaiting confirmation. The inbox accepts each message ID once. */
export function createReplyBox(thread: string, drafts?: ReplyDrafts) {
  const listeners = new Set<() => void>();
  let state: Snapshot = { active: { input: createTokenInputState() }, saved: [], sending: 0 };
  let pending: Promise<void> | undefined;

  function keep() {
    if (!drafts) return;
    if (pending || !empty(state.active) || state.saved.length) drafts.set(thread, box);
    else drafts.delete(thread);
  }
  function change(active: Draft, saved = state.saved, sending = state.sending) {
    state = { active, saved, sending };
    keep();
    for (const notify of listeners) notify();
  }

  const box: ReplyBox = {
    read: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    dispatch(action: TokenInputAction) {
      const { input, error, retry } = state.active;
      const next = tokenInputReducer(input, action);
      if (input === next) return;
      const unedited = input.draftText === next.draftText && input.segments === next.segments;
      change({ input: next, retry, error: unedited ? error : undefined });
    },
    // An earlier send failed while the reader was already typing the next.
    // Show either draft without merging the messages or sending anything.
    swap() {
      const [next, ...others] = state.saved;
      if (!next) return;
      if (!empty(state.active)) others.push(state.active);
      change(next, others);
    },
    async send(deliver: SendReply) {
      const original = state.active;
      const payload = serializeTokenInput(original.input);
      if (!payload.text && !payload.tokens.length) return;
      const retry = original.retry;
      const id = retry && sameMessage(payload, retry.payload) ? retry.id : crypto.randomUUID();
      const restore = (error: string, uncertain: boolean) => {
        const failed = {
          input: original.input,
          error,
          retry: uncertain ? { id, payload } : undefined,
        };
        if (empty(state.active)) change(failed);
        else change(state.active, [...state.saved, failed]);
      };
      // The box clears immediately. Hand messages to the host in order,
      // even across a thread switch or a slow acknowledgment.
      const post = async () => {
        try {
          const result = await deliver(payload, id);
          // A recorded failure is final for this ID. A lost response is
          // ambiguous, so retry that exact ID to avoid a duplicate delivery.
          if (result) restore(result.failed, false);
        } catch (error) {
          restore(error instanceof Error ? error.message : "Could not reach Med.", true);
        }
      };
      const queued = (pending ?? Promise.resolve()).then(post);
      pending = queued;
      change({ input: createTokenInputState() }, state.saved, state.sending + 1);
      await queued;
      if (pending === queued) pending = undefined;
      change(state.active, state.saved, state.sending - 1);
    },
  };
  return box;
}
