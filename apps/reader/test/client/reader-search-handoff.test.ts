import { createSearchHandler } from "@/features/reader/search/search-handler";
import type { SearchWorkerResponse } from "@/features/reader/search/search-protocol";
import { useReaderBookSearch } from "@/features/reader/search/use-reader-book-search";
import type { UseReaderSessionResult } from "@/features/reader/hooks/use-reader-session";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";

vi.mock("@/hooks/use-notes-query", () => ({ useBookNotesQuery: () => ({ data: [] }) }));
vi.mock("@tanstack/react-hotkeys", () => ({ useHotkey: () => {} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("waits for the requested chapter's search and keeps its active mark on later retries", async () => {
  // Run the real search handler, replacing only Worker transport.
  vi.stubGlobal(
    "Worker",
    class {
      onmessage?: (e: { data: SearchWorkerResponse }) => void;
      postMessage = createSearchHandler((data) => this.onmessage?.({ data }));
      terminate() {}
    },
  );
  const request = { query: "needle", chapterIndex: 2, start: 7, end: 13 };
  const entries = [0, 1, 2].map((index) => ({
    index,
    href: String(index),
    spineItemId: String(index),
    title: "",
  }));
  const texts = ["needle", "needle ".repeat(35), "needle needle"].map((fullText) => ({
    fullText,
    blockStarts: new Map([["p", 0]]),
  }));
  const onOpen = vi.fn();
  const goToTextOffset = vi.fn();
  const { result, rerender } = renderHook(
    ({ available }) =>
      useReaderBookSearch({
        bookId: "book",
        idea: null,
        request,
        displayReady: true,
        settledPaintReady: false,
        open: false,
        marks: { containerRef: { current: null }, contentKey: "" },
        onOpen,
        session: {
          state: {
            pagination: { spread: null, searchLocations: {} },
            navigation: { currentChapterIndex: 0 },
            chapters: { entries },
            highlights: [],
          },
          actions: { goToTextOffset },
          resources: {
            locateTextOffsets: vi.fn(),
            chapterAccess: {
              getCanonicalText: (index: number) =>
                available.includes(index) ? texts[index] : null,
              getBlocks: () => null,
            },
          },
        } as unknown as UseReaderSessionResult,
      }),
    { initialProps: { available: [0] } },
  );
  const state = () => result.current.search.state;
  await waitFor(() => expect(state().results).toHaveLength(1));
  rerender({ available: [0, 2] });
  await waitFor(() => expect(goToTextOffset).toHaveBeenCalledWith(2, 7, "search-preview"));
  expect(state().activeIndex).toBe(2);
  rerender({ available: [0, 1, 2] });
  await waitFor(() => expect(state().results).toHaveLength(38));
  expect(state().activeIndex).toBe(37);
  expect(state().shown).toBeGreaterThan(37);
  expect(goToTextOffset).toHaveBeenCalledTimes(1);
  expect(onOpen).not.toHaveBeenCalled();
});
