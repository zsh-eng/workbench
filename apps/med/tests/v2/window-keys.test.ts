import { describe, expect, it } from "vite-plus/test";
import { windowAction } from "@/v2/behaviors/window-keys";
import { ariaKeys, chordKeys, keyLabel, primaryKey } from "@/v2/theme/keys";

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
      windowAction({ ...key, key: "N", metaKey: true, shiftKey: true }, true, false),
    ).toBeUndefined();
  });
  it("distinguishes file opening, content search, commands and pane keys", () => {
    const mac = { ...key, metaKey: true };
    expect(windowAction({ ...mac, key: "K", shiftKey: true }, true, true)).toBe("files");
    expect(windowAction({ ...mac, key: "k" }, true, true)).toBe("commands");
    expect(windowAction({ ...mac, key: "o" }, true, true)).toBe("files");
    expect(windowAction({ ...mac, key: "O", shiftKey: true }, true, true)).toBe("symbols");
    expect(windowAction({ ...key, key: "K", ctrlKey: true, shiftKey: true }, false, true)).toBe(
      "files",
    );
    expect(windowAction({ ...mac, key: "F", shiftKey: true }, true, true)).toBe("content");
    expect(windowAction({ ...key, code: "Digit1", altKey: true }, true, false)).toBe("review");
    expect(windowAction({ ...key, code: "Digit2", altKey: true }, true, true)).toBeUndefined();
  });
  it("reserves the macOS fullscreen chord", () => {
    const fullscreen = { ...key, code: "KeyF", key: "f", metaKey: true, ctrlKey: true };
    expect(primaryKey(fullscreen)).toBe(false);
    expect(windowAction(fullscreen, true, false)).toBeUndefined();
  });
  it("leaves Option R and W for typing in editors", () => {
    for (const [code, action] of [
      ["KeyR", "resume-search"],
      ["KeyW", "close-file"],
    ] as const) {
      const event = { ...key, code, altKey: true };
      expect(windowAction(event, true, false)).toBe(action);
      expect(windowAction(event, true, true)).toBeUndefined();
    }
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
