/**
 * Writes to a document that the host guards with a revision number. The
 * writes go one at a time, and each sends the revision that the answer before
 * it gave, so two quick writes do not conflict. No React or DOM.
 */

export interface Revisioned {
  readonly revision: number;
}

export interface RevisionChain<S extends Revisioned> {
  /** The newest state that the host gave. */
  latest(): S;
  /** Takes a state that the host gave. False, and no change, when `latest` is newer. */
  observe(state: S): boolean;
  /** Sends a write after the writes before it. `send` gets the revision to expect. */
  write(send: (expectedRevision: number) => Promise<S>): Promise<S>;
}

export function createRevisionChain<S extends Revisioned>(first: S): RevisionChain<S> {
  let latest = first;
  let tail: Promise<unknown> = Promise.resolve();
  const observe = (state: S) => {
    if (state.revision < latest.revision) return false;
    latest = state;
    return true;
  };
  return {
    latest: () => latest,
    observe,
    write(send) {
      const answer = tail
        .then(() => send(latest.revision))
        .then((state) => {
          observe(state);
          return state;
        });
      // A write that failed does not stop the writes after it.
      tail = answer.catch(() => undefined);
      return answer;
    },
  };
}
