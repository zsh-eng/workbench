import { describe, expect, it } from "vite-plus/test";
import { columnSize } from "@/v2/behaviors/window-column";

describe("window columns", () => {
  it("starts with the normal desktop widths", () => {
    expect(columnSize("threads", 1440).width).toBe(272);
    expect(columnSize("review", 1168).width).toBe(724);
    expect(columnSize("inspector", 1168).width).toBe(300);
    expect(columnSize("changes", 1168).width).toBe(440);
    expect(columnSize("notes", 1168, Number.NaN).width).toBe(440);
  });
  it("keeps the transcript usable even when both columns were large", () => {
    for (const width of [900, 961, 1024, 1103, 1200, 1400, 1792]) {
      const room = width - columnSize("threads", width, 440).width;
      expect(room).toBeGreaterThanOrEqual(600);
      for (const kind of ["review", "notes", "changes", "inspector"] as const) {
        const { min, max, width: panel } = columnSize(kind, room, 1600);
        expect(panel).toBeGreaterThanOrEqual(min);
        expect(panel).toBeLessThanOrEqual(max);
        expect(room - panel).toBeGreaterThanOrEqual(300);
      }
    }
  });
});
