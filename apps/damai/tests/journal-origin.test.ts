import { afterEach, expect, test, vi } from "vite-plus/test";
import { JournalConnection } from "../src/journal/Pair";
import type { Journal } from "../src/journal/store";
import { syncJournal } from "../src/journal/sync";
import { pairWith } from "../src/vault/sync";

vi.mock("@stylexjs/stylex", () => ({ create: () => ({}) }));
vi.mock("../src/design/tokens.stylex", () => ({ d: {}, t: {} }));
vi.mock("../src/journal/controls", () => ({ Sheet: () => null }));
vi.mock("../src/journal/sync", () => ({ syncJournal: vi.fn() }));

const notes = "https://notes.example";
const journal = "https://journal.example";
const token = "t".repeat(32);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open(native?: { hubOrigin?: string; journalOrigin?: string }, prior?: string) {
  vi.stubGlobal("location", new URL("https://app.example"));
  vi.stubGlobal("window", Object.assign(new EventTarget(), { damaiNative: native }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("sessionStorage", {
    getItem: () => (prior ? JSON.stringify({ address: prior, token }) : null),
    removeItem: vi.fn(),
    setItem: vi.fn(),
  });
  const db: Pick<Journal, "subscribe"> = { subscribe: () => () => {} };
  const wire = new JournalConnection(db as Journal);
  const stop = wire.start();
  return { wire, stop };
}

test("packaging never connects on its own or resumes a stale Journal endpoint", () => {
  for (const native of [{}, { hubOrigin: notes }, { hubOrigin: notes, journalOrigin: journal }]) {
    const { wire, stop } = open(native, notes);
    try {
      expect(wire.read().phase).toBe("private");
      expect(() => wire.connect({ address: notes, token })).toThrow(/installation/);
      expect(syncJournal).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  }
});

test("Journal-only packaging does not admit that endpoint for vault sync or agent presence", () => {
  const { wire, stop } = open({ journalOrigin: journal });
  try {
    expect(() => pairWith(journal, token)).toThrow(/installation/);
    expect(syncJournal).not.toHaveBeenCalled();
    wire.connect({ address: journal, token });
    expect(syncJournal).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

test("browsers and an explicitly shared proxy accept an exact address for either service", () => {
  for (const native of [undefined, { hubOrigin: notes, journalOrigin: notes }]) {
    const { wire, stop } = open(native);
    try {
      expect(pairWith(notes, token).origin).toBe(notes);
      expect(() => wire.connect({ address: notes + "/api", token })).toThrow();
      wire.connect({ address: notes, token });
    } finally {
      stop();
    }
  }
  expect(syncJournal).toHaveBeenCalledTimes(2);
});
