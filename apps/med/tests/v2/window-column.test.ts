import { describe, expect, it } from "vite-plus/test";
import { columnSize } from "@/v2/behaviors/window-column";

describe("window columns", () => {
  it("starts with the normal desktop widths", () => {
    expect(columnSize("threads", 1440).width).toBe(272);
    expect(columnSize("workspace", 1168).width).toBe(584);
    expect(columnSize("workspace", 1168, Number.NaN).width).toBe(584);
  });
  it("keeps the transcript usable even when both columns were large", () => {
    for (const width of [900, 961, 1024, 1103, 1200, 1400, 1792]) {
      const room = width - columnSize("threads", width, 440).width;
      expect(room).toBeGreaterThanOrEqual(600);

      const { min, max, width: panel } = columnSize("workspace", room, 1600);
      expect(panel).toBeGreaterThanOrEqual(min);
      expect(panel).toBeLessThanOrEqual(max);
      expect(room - panel).toBeGreaterThanOrEqual(300);
    }
  });
});
