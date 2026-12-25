import {
  PaginationEngine,
  type EnginePaginationEvent,
  type PaginationEngineWork,
} from "@/lib/pagination-v2/engine";
import type { PaginationCommand } from "@/lib/pagination-v2/protocol";
import type {
  FontConfig,
  LayoutTheme,
  PageSlice,
  PaginationConfig,
  SpreadConfig,
} from "@/lib/pagination-v2";
import { parseChapterHtml } from "@/lib/pagination-v2";
import { describe, expect, it } from "vite-plus/test";

const BASE_FONT_CONFIG: FontConfig = {
  bodyFamily: '"Inter", sans-serif',
  headingFamily: '"Inter", sans-serif',
  codeFamily: '"Courier New", monospace',
  baseSizePx: 16,
};

const BASE_LAYOUT_THEME: LayoutTheme = {
  baseFontSizePx: 16,
  lineHeightFactor: 1.5,
  paragraphSpacingFactor: 1.2,
  headingSpaceAbove: 1.5,
  headingSpaceBelow: 0.7,
  textAlign: "left",
};

const BASE_CONFIG: PaginationConfig = {
  fontConfig: BASE_FONT_CONFIG,
  layoutTheme: BASE_LAYOUT_THEME,
  viewport: { width: 620, height: 860 },
};

const BASE_SPREAD_CONFIG: SpreadConfig = {
  columns: 1,
  chapterFlow: "continuous",
};

function runWork(work: PaginationEngineWork): void {
  while (!work.next().done) {
    // Exhaust the engine's cooperative work unit.
  }
}

function runCommand(
  engine: PaginationEngine,
  command: PaginationCommand,
): void {
  runWork(engine.createWork(command));
}

function collectRenderedImageSlices(
  events: EnginePaginationEvent[],
): PageSlice[] {
  const slices: PageSlice[] = [];

  for (const event of events) {
    if (
      event.type === "partialReady" ||
      event.type === "ready" ||
      event.type === "pageContent"
    ) {
      for (const slot of event.spread.slots) {
        if (slot.kind !== "page") continue;
        for (const slice of slot.page.content) {
          if (slice.type === "image") {
            slices.push(slice);
          }
        }
      }
    }
  }

  return slices;
}

function renderSingleChapter(html: string): PageSlice[] {
  const events: EnginePaginationEvent[] = [];
  const engine = new PaginationEngine((event) => events.push(event));
  const blocks = parseChapterHtml(html);

  runCommand(engine, {
    type: "init",
    totalChapters: 1,
    paginationConfig: BASE_CONFIG,
    spreadConfig: BASE_SPREAD_CONFIG,
    initialChapterIndex: 0,
    firstChapterBlocks: blocks,
  });

  return collectRenderedImageSlices(events);
}

function hasImageSlice(slices: PageSlice[], src: string): boolean {
  return slices.some((slice) => slice.type === "image" && slice.src === src);
}

describe("Pagination cover image regressions", () => {
  it("renders image-only headings as page slices", () => {
    const slices = renderSingleChapter(`
      <h1 class="cubierta" title="Book One: The Way of Kings">
        <img alt="book1" src="../Images/book1.jpg" />
      </h1>
    `);

    expect(hasImageSlice(slices, "../Images/book1.jpg")).toBe(true);
  });

  it("renders svg image cover pages as page slices", () => {
    const slices = renderSingleChapter(`
      <div class="x-ebookmaker-cover">
        <svg xmlns="http://www.w3.org/2000/svg"
             xmlns:xlink="http://www.w3.org/1999/xlink"
             viewBox="0 0 1500 2114"
             width="100%"
             height="100%">
          <image width="1500"
                 height="2114"
                 xlink:href="1098001722820821904_cover.jpg" />
        </svg>
      </div>
    `);

    expect(hasImageSlice(slices, "1098001722820821904_cover.jpg")).toBe(true);
  });
});
