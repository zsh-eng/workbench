import { afterEach, expect, test, vi } from "vite-plus/test";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("Mac defaults leave existing shortcuts in charge, including the native menu", async () => {
  vi.stubGlobal("navigator", { platform: "MacIntel", maxTouchPoints: 0 });
  const { binding, matchChord, rebind } = await import("../src/shell/commands");
  const { syncNativeBindings } = await import("../src/design/bindings");
  const send = vi.fn(async (_bindings: { id: string; chord: string }[]) => {});
  const damaiNative = { platform: "macos", setBindings: send };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { damaiNative }));

  const keymap = { "editor.wrap": "Mod+d", "editor.lines": "Mod+Shift+\\" };
  const saved = { keymap };
  expect(matchChord(saved, "Mod+d")).toBe("editor.wrap");
  expect(matchChord(saved, "Mod+Shift+\\")).toBe("editor.lines");
  expect(binding(saved, "pane.right")).toBe("Mod+\\");
  expect(binding(saved, "pane.down")).toBe("Mod+Shift+d");
  const release = syncNativeBindings(keymap);
  const bindings = send.mock.calls[0][0];
  expect(bindings.find((b) => b.id === "pane.right")?.chord).toBe("Mod+\\");
  expect(bindings.find((b) => b.id === "pane.down")?.chord).toBe("Mod+Shift+d");
  expect(bindings.filter((b) => b.chord === "Mod+d").map((b) => b.id)).toEqual(["editor.wrap"]);
  release?.();

  const custom = { keymap: rebind(saved, "pane.right", "Mod+Shift+u") };
  expect(matchChord(custom, "Mod+Shift+u")).toBe("pane.right");
  expect(matchChord(custom, "Mod+\\")).toBeUndefined();
  expect(rebind(custom, "pane.right")).toEqual(keymap);
  const cleared = { keymap: rebind({}, "pane.down", "") };
  expect(matchChord(cleared, "Mod+Shift+d")).toBeUndefined();
  expect(matchChord(cleared, "Mod+Shift+\\")).toBeUndefined();
});

test("taking a Mac split alias leaves its primary available and vice versa", async () => {
  vi.stubGlobal("navigator", { platform: "MacIntel", maxTouchPoints: 0 });
  const { binding, matchChord, rebind } = await import("../src/shell/commands");
  const alias = { keymap: rebind({}, "editor.lines", "Mod+\\") };
  expect(matchChord(alias, "Mod+\\")).toBe("editor.lines");
  expect(matchChord(alias, "Mod+d")).toBe("pane.right");
  const primary = { keymap: rebind({}, "editor.wrap", "Mod+d") };
  expect(matchChord(primary, "Mod+d")).toBe("editor.wrap");
  expect(matchChord(primary, "Mod+\\")).toBe("pane.right");
  const both = { keymap: rebind(primary, "editor.lines", "Mod+\\") };
  expect(binding(both, "pane.right")).toBeUndefined();
  expect(matchChord(both, "Mod+\\")).toBe("editor.lines");
  expect(matchChord(both, "Mod+d")).toBe("editor.wrap");
});

for (const [platform, maxTouchPoints] of [
  ["Win32", 0],
  ["Linux x86_64", 0],
  ["iPhone", 5],
  ["MacIntel", 5],
] as const) {
  test(
    platform + " with " + maxTouchPoints + " touch points keeps backslash defaults",
    async () => {
      vi.stubGlobal("navigator", { platform, maxTouchPoints });
      const { binding, matchChord } = await import("../src/shell/commands");
      expect(binding({}, "pane.right")).toBe("Mod+\\");
      expect(binding({}, "pane.down")).toBe("Mod+Shift+\\");
      expect(matchChord({}, "Mod+d")).toBeUndefined();
      expect(matchChord({}, "Mod+Shift+d")).toBeUndefined();
      expect(matchChord({ keymap: { "editor.lines": "Mod+\\" } }, "Mod+\\")).toBe("editor.lines");
    },
  );
}
