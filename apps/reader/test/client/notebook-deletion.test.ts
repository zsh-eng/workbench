import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { useNotebookDeletion } from "@/features/reader/hooks/use-notebook-deletion";

type Shown = { message: string; undo?: { onUndo: () => void } };

const mocks = vi.hoisted(() => {
  const state: { shown: Record<string, unknown> | null } = { shown: null };
  return {
    state,
    // The toast as the page would draw it: `update` changes it in place.
    showLiftToast: vi.fn((options: Record<string, unknown>) => {
      state.shown = { ...options };
      return {
        showing: true,
        update: (next: Record<string, unknown>) => {
          state.shown = { ...state.shown, ...next };
        },
        dismiss: () => {},
      };
    }),
    error: vi.fn(),
    hotkey: vi.fn(),
  };
});
vi.mock("@/components/ui/lift-toast", () => ({
  showLiftToast: mocks.showLiftToast,
}));
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }));
vi.mock("@tanstack/react-hotkeys", () => ({ useHotkey: mocks.hotkey }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.state.shown = null;
});

/** The toast as it stands now. Undone, it has no Undo left to offer. */
function shownToast() {
  return mocks.state.shown as unknown as Shown;
}

function pressUndo() {
  const event = new KeyboardEvent("keydown", { key: "z", cancelable: true });
  mocks.hotkey.mock.lastCall![1](event);
  return event;
}

it("keeps failed restores available and prevents duplicate Undo during a pending restore", async () => {
  let finish!: () => void;
  const restore = vi
    .fn<(entry: { id: string }) => Promise<void>>()
    .mockRejectedValueOnce(new Error("Storage unavailable"))
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
  const { result } = renderHook(() =>
    useNotebookDeletion({
      remove: async () => true,
      restore,
      shortcutEnabled: true,
    }),
  );
  await act(async () => {
    await result.current.deleteEntry({ kind: "note", id: "note" });
  });
  await act(async () => {
    expect(pressUndo().defaultPrevented).toBe(true);
  });
  expect(mocks.error).toHaveBeenCalled();
  expect(result.current.restoredEntries.current.has("note")).toBe(false);
  await act(async () => {
    pressUndo();
    pressUndo();
  });
  expect(restore).toHaveBeenCalledTimes(2);
  await act(async () => {
    finish();
  });
  expect(result.current.restoredEntries.current.has("note")).toBe(true);
  // The toast that offered Undo says so itself.
  expect(shownToast()).toMatchObject({ message: "Restored", undo: undefined });
  expect(pressUndo().defaultPrevented).toBe(false);
});

it("gathers quick deletions into one toast, whose Undo restores them all in place", async () => {
  const restore = vi.fn(async (_entry: {id:string}) => {});
  const { result } = renderHook(() =>
    useNotebookDeletion({
      remove: async () => true,
      restore,
      shortcutEnabled: true,
    }),
  );
  for (const id of ["a", "b", "c"])
    await act(async () => {
      await result.current.deleteEntry({ kind: "highlight", id });
    });
  const first = shownToast();
  expect(first.message).toBe("3 highlights deleted");
  // Every deletion joined the one toast.
  expect(mocks.showLiftToast).toHaveBeenCalledOnce();
  await act(async () => {
    shownToast().undo!.onUndo();
  });
  await vi.waitFor(() => expect(restore).toHaveBeenCalledTimes(3));
  expect(restore.mock.calls.map(([entry]) => entry.id)).toEqual([
    "c",
    "b",
    "a",
  ]);
  expect(mocks.showLiftToast).toHaveBeenCalledOnce();
  expect(shownToast()).toMatchObject({ message: "Restored", undo: undefined });
  expect(pressUndo().defaultPrevented).toBe(false);
});

it("takes back one deletion at a time from the keyboard, and the toast counts down", async () => {
  const restore = vi.fn(async (_entry: {id:string}) => {});
  const { result } = renderHook(() =>
    useNotebookDeletion({
      remove: async () => true,
      restore,
      shortcutEnabled: true,
    }),
  );
  await act(async () => {
    await result.current.deleteEntry({ kind: "note", id: "a" });
  });
  await act(async () => {
    await result.current.deleteEntry({ kind: "highlight", id: "b" });
  });
  expect(shownToast().message).toBe("1 note and 1 highlight deleted");
  await act(async () => {
    pressUndo();
  });
  expect(restore).toHaveBeenLastCalledWith({ kind: "highlight", id: "b" });
  expect(shownToast()).toMatchObject({ message: "Note deleted" });
  await act(async () => {
    pressUndo();
  });
  expect(restore).toHaveBeenLastCalledWith({ kind: "note", id: "a" });
  expect(shownToast()).toMatchObject({ message: "Restored", undo: undefined });
});

it("does not add a failed deletion to the undo history", async () => {
  const restore = vi.fn();
  const { result } = renderHook(() =>
    useNotebookDeletion({
      remove: async () => false,
      restore,
      shortcutEnabled: true,
    }),
  );
  await act(async () => {
    expect(await result.current.deleteEntry({ kind: "note", id: "note" })).toBe(
      false,
    );
  });
  expect(pressUndo().defaultPrevented).toBe(false);
  expect(restore).not.toHaveBeenCalled();
  expect(mocks.showLiftToast).not.toHaveBeenCalled();
});
