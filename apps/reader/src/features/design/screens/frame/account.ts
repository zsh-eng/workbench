import type { LabAccount } from "@/features/sync-lab/runtime";
import type { ScreenId } from "../frames";

/** The sample reader, as the Library and the account menu show them. */
export const SAMPLE_READER: LabAccount = {
  status: "signed-in",
  user: {
    id: "design-sample-reader",
    name: "Ada Reader",
    email: "ada@example.com",
  },
};

export const SIGNED_OUT: LabAccount = { status: "signed-out" };

/** The account a screen shows on the sample: a new reader has none. */
export function accountFor(screen: ScreenId | null, state: string) {
  if (screen === "home") return SIGNED_OUT;
  if (screen === "account" && state === "signed-out") return SIGNED_OUT;
  return SAMPLE_READER;
}

/** A value the app reads through the runtime, and the driver changes. */
export interface Cell<T> {
  get: () => T;
  set: (next: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export function cell<T>(initial: T): Cell<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
