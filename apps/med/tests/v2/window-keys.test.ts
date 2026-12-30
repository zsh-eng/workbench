import { describe, expect, it } from "vite-plus/test";
import { windowAction } from "@/v2/behaviors/window-keys";
import { ariaKeys, chordKeys, keyLabel } from "@/v2/theme/keys";

describe("window shortcuts", () => {
  const key = {
    code: "KeyN",
    key: "n",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };

  it("leaves text entry, dead keys and AltGr alone", () => {
    expect(windowAction({ ...key, key: "?" }, true, true)).toBeUndefined();
    expect(windowAction({ ...key, altKey: true, key: "Dead" }, true, true)).toBeUndefined();
    expect(windowAction({ ...key, ctrlKey: true, altKey: true }, false, false)).toBeUndefined();
    expect(windowAction({ ...key, altKey: true, key: "Dead" }, true, false)).toBe("new");
  });
  it("respects native editing and zoom, including shifted keys", () => {
    for (const code of ["k", "b", "e"]) {
      expect(windowAction({ ...key, key: code, ctrlKey: true }, true, true)).toBeUndefined();
    }
    const minus = { ...key, ctrlKey: true, code: "Minus", key: "-" };
    expect(windowAction(minus, false, true)).toBeUndefined();
    expect(windowAction(minus, true, true)).toBe("back");
    expect(windowAction({ ...minus, key: "_", shiftKey: true }, true, true)).toBe("forward");
    expect(windowAction({ ...key, key: "B", ctrlKey: true, shiftKey: true }, false, true)).toBe(
      "panel",
    );
    expect(
      windowAction({ ...key, key: "K", metaKey: true, shiftKey: true }, true, false),
    ).toBeUndefined();
  });
  it("shares keys between a rendered chord and assistive technology on both platforms", () => {
    expect(ariaKeys("Mod+Shift+B", "mac")).toBe("Meta+Shift+B");
    expect(ariaKeys("Mod+Shift+B", "other")).toBe("Control+Shift+B");
    expect(ariaKeys("⌥↵", "other")).toBe("Alt+Enter");
    expect(ariaKeys("⌘↵", "other")).toBe("Control+Enter");
    expect(ariaKeys("Esc", "mac")).toBe("Escape");
    expect(chordKeys("Mod+Enter").map((k) => keyLabel(k, "mac"))).toEqual(["⌘", "↵"]);
    expect(chordKeys("Mod+Enter").map((k) => keyLabel(k, "other"))).toEqual(["Ctrl", "Enter"]);
  });
});
