import { afterEach, expect, test, vi } from "vite-plus/test";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("the two sidebar chords are unique and saved assignments win in Mac menus", async () => {
  vi.stubGlobal("navigator", { platform: "MacIntel", maxTouchPoints: 0 });
  const { binding, commands, matchChord, rebind } = await import("../src/shell/commands");
  const { syncNativeBindings } = await import("../src/design/bindings");
  const send = vi.fn(async (_bindings: { id: string; chord: string }[]) => {});
  const damaiNative = { platform: "macos", setBindings: send };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { damaiNative }));

  const all = commands.flatMap(({ chord, alternate }) => [chord, alternate].filter(Boolean));
  expect(new Set(all).size).toBe(all.length);
  expect(matchChord({}, "Mod+b")).toBe("view.sidebar");
  expect(matchChord({}, "Mod+Shift+b")).toBe("view.inspector");
  expect(matchChord({}, "Mod+Shift+i")).toBeUndefined();
  const keymap = { "editor.wrap": "Mod+Shift+b", "view.sidebar": "" };
  expect(binding({ keymap }, "view.inspector")).toBeUndefined();
  expect(matchChord({ keymap }, "Mod+b")).toBeUndefined();
  const release = syncNativeBindings(keymap);
  const sent = send.mock.calls[0][0];
  expect(sent.filter((b) => b.chord === "Mod+Shift+b").map((b) => b.id)).toEqual(["editor.wrap"]);
  expect(sent.some((b) => b.id === "view.sidebar" || b.id === "view.inspector")).toBe(false);
  release?.();
  const assigned = rebind({ keymap }, "view.inspector", "Mod+Shift+b");
  expect(matchChord({ keymap: assigned }, "Mod+Shift+b")).toBe("view.inspector");
});

for (const platform of ["MacIntel", "Win32"]) {
  test(platform + " uses physical pane directions and protects international input", async () => {
    vi.stubGlobal("navigator", { platform, maxTouchPoints: 0 });
    const { chordOf, matchChord, rebind } = await import("../src/shell/commands");
    const event = (key: string, code: string, extra: Partial<KeyboardEvent> = {}) =>
      ({ key, code, altKey: true, getModifierState: () => false, ...extra }) as KeyboardEvent;
    for (const [letter, mac, direction] of [
      ["H", "˙", "left"],
      ["J", "∆", "down"],
      ["K", "˚", "up"],
      ["L", "¬", "right"],
    ]) {
      const chord = chordOf(
        event(platform === "MacIntel" ? mac : letter.toLowerCase(), "Key" + letter),
      );
      expect(matchChord({}, chord)).toBe("focus." + direction);
      expect(matchChord({ keymap: rebind({}, "focus." + direction, "") }, chord)).toBeUndefined();
    }
    expect(chordOf(event("Dead", "KeyH"))).toBe("");
    expect(chordOf(event("h", "KeyH", { isComposing: true }))).toBe("");
    expect(chordOf(event("h", "KeyH", { keyCode: 229 }))).toBe("");
    const option = event("˙", "KeyH", { getModifierState: (name) => name === "AltGraph" });
    expect(chordOf(option)).toBe(platform === "MacIntel" ? "Alt+h" : "");
    expect(matchChord({}, "Mod+Alt+ArrowLeft")).toBeUndefined();
  });
}
