// This model sees plain Markdown and browser graphemes, never editor offsets,
// rendered text, or the Vim adapter. Keep a title and a final line so that
// the linewise clipboard assertion has no ambiguous trailing newline.
export const original = [
  "# Field notes",
  "",
  "🏔️E\u0301👩🏽‍💻🇸🇬 at dawn",
  "",
  "- [ ] Watch the **tide**",
  "- Count 🐟 near the jetty",
  "",
  "> A *quiet* place",
  "",
  "## At noon",
  "",
  "Read [the chart](https://example.test).",
  "",
  "End.",
].join("\n");

type Stroke = [method: "type" | "press" | "insertText" | "paste", text: string];

export function* edits(seed: number, count = 23) {
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  const fragments = ["## ", "- [ ] ", "> ", "🌊", "e\u0301", "👩🏽‍💻", "**ebb**", "海"];
  const lines = original.split("\n");
  const step = (...keys: Stroke[]) => ({ keys, source: lines.join("\n") });
  const escape: Stroke = ["press", "Escape"];
  // A backward delete after a supplementary character used to leave an
  // unpaired surrogate and break the durable copy. Visual paste split it
  // in two. Undoing R could undo the previous edit along with it.
  const undoDelete = step(["type", "u"]);
  lines[2] = lines[2].slice("🏔️".length);
  yield step(["type", "3G0lX"]);
  yield undoDelete;
  yield step(["press", "Control+r"]);
  lines[2] = lines[2].replace("👩🏽‍💻", "👩🏽‍💻👩🏽‍💻");
  yield step(["type", "3G0lvyp"]);
  const undoReplace = step(["type", "u"]);
  lines[2] = lines[2].replace("👩🏽‍💻👩🏽‍💻", "AB");
  yield step(["type", "3G0lRAB"], escape);
  yield undoReplace;
  yield step(["press", "Control+r"]);

  // Vim's change command should undo as a unit. Both visual and counted
  // replacements occupy one character per glyph, even before a second edit.
  const beforeChange = lines[2];
  lines[2] = lines[2].replace("E\u0301", "Q");
  yield step(["type", "3G0clQ"], escape);
  lines[2] = beforeChange;
  yield step(["type", "u"]);
  lines[2] = lines[2].replace("E\u0301", "X");
  yield step(["type", "3G0vrX"]);
  lines[2] = lines[2].replace("🇸🇬 ", "Z");
  yield step(["type", "3G03l2rZx"]);

  // A native paste switches Vim to insert mode. Further typing should
  // continue immediately after that paste, before the adjacent emoji.
  lines[5] = lines[5].replace("🐟", "🌅!🐟");
  yield step(["type", "6G08l"], ["paste", "🌅"], ["type", "!"], escape);

  // Continue an existing task and edit a heading while its prefix is live.
  lines[9] = "### At noon";
  yield step(["type", "10G0i#"], escape);
  lines.splice(5, 0, "- [ ] 雨だれ");
  yield step(["type", "5GA"], ["press", "Enter"], ["insertText", "雨だれ"], escape);

  for (let i = 0; i < count; i++) {
    const n = 1 + pick(lines.length - 2);
    const line = lines[n];
    const cells = Array.from(segmenter.segment(line), (g) => g.segment);
    const at = pick(cells.length);
    const start = n + 1 + "G0";
    const cursor = start + (at ? at + "l" : "");
    const action = pick(7);
    if (action === 0 && lines.length > 4) {
      lines.splice(n, 1);
      yield step(["type", start + "dd"]);
    } else if (action === 1) {
      lines.splice(n, 0, line);
      yield step(["type", start + "yyP"]);
    } else if (!line || action === 2 || action === 3) {
      const text = fragments[pick(fragments.length)];
      const append = action === 3;
      cells.splice(at + Number(append), 0, text);
      lines[n] = cells.join("");
      yield step(["type", cursor + (append ? "a" : "i")], ["insertText", text], escape);
    } else if (action === 4) {
      cells.splice(at, 0, cells[at]);
      lines[n] = cells.join("");
      yield step(["type", cursor + "vyp"]);
    } else {
      const length = 1 + pick(Math.min(3, cells.length - at));
      cells.splice(at, length);
      lines[n] = cells.join("");
      yield step([
        "type",
        cursor + (action === 5 ? length + "x" : "v" + "l".repeat(length - 1) + "d"),
      ]);
    }
  }
}

// Exercise the real clipboard handlers without touching user data. The
// live DOM intentionally omits syntax that must survive copy and paste.
export function pasteMarkdown(content: Element, text: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  content.dispatchEvent(
    new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
  );
}

export function copyMarkdown(content: Element) {
  const clipboardData = new DataTransfer();
  content.dispatchEvent(
    new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }),
  );
  return clipboardData.getData("text/plain");
}

// Dot repeats a characterwise visual edit at the new cursor. Verify each
// undo separately so a repeat can't accidentally absorb the original edit.
const repeats = [
  // Text, edit, after edit, move and repeat, after repeat.
  ["🌊abcdefghi", "vld", "bcdefghi", ".", "defghi"],
  ["👩🏽‍💻abcdefghi", "lvhd", "bcdefghi", ".", "defghi"],
  ["ab🇸🇬cdefghi", "vld", "🇸🇬cdefghi", ".", "defghi"],
  ["abcE\u0301de🌊fg", "2lv2hd", "E\u0301de🌊fg", ".", "🌊fg"],
  ["x🌊abcdefghi", "lvlcZ", "xZbcdefghi", "l.", "xZZdefghi"],
  ["ab👩🏽‍💻cdefghi", "lvhrZ", "ZZ👩🏽‍💻cdefghi", "ll.", "ZZZZdefghi"],
];
export const repeatSource = repeats.map(([text]) => text).join("\n");

export function* visualRepeats() {
  for (const [row, [original, edit, changed, dot, repeated]] of repeats.entries()) {
    const start = row + 1 + "G0";
    const keys = (start + edit).split("");
    if (edit.includes("c")) keys.push("Escape");
    yield { row, keys, text: changed };
    yield { row, keys: dot.split(""), text: repeated };
    yield { row, keys: ["u"], text: changed };
    yield { row, keys: ["u"], text: original };
  }
}

// Dispatch the Paste shortcut without reading the system clipboard.
// AltGr on a layout where AltGr+E produces € must still overwrite text.
export function replaceShortcuts(content: Element) {
  const key = (options: KeyboardEventInit) =>
    content.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options }),
    );
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const pasteAllowed = key({ key: "v", code: "KeyV", metaKey: mac, ctrlKey: !mac });
  key({ key: "€", code: "KeyE", ctrlKey: true, altKey: true, modifierAltGraph: true });
  return pasteAllowed;
}
