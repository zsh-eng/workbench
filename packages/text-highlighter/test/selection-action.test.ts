import { afterEach, describe, expect, test } from "vite-plus/test";
import { createSelectionActionCapture } from "../src/selection-action";

function selectText(node: Text, start: number, end: number) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

describe("createSelectionActionCapture", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    window.getSelection()?.removeAllRanges();
  });

  test("captures adjusted selection on pointerdown even if selection clears before click", () => {
    const prose = document.createElement("p");
    prose.textContent = "Alpha beta gamma delta";
    const tools = document.createElement("div");
    tools.setAttribute("data-selection-tools", "");
    const button = document.createElement("button");
    tools.append(button);
    document.body.append(prose, tools);

    const capture = createSelectionActionCapture({
      toolsSelector: "[data-selection-tools]",
      read: (range) => (range ? range.toString() : null),
    });

    const text = prose.firstChild as Text;
    // Initial selection
    selectText(text, 0, 5);
    // Adjusted selection
    selectText(text, 6, 16);

    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    // Simulate iOS WebKit clearing selection between pointerdown and click
    window.getSelection()?.removeAllRanges();

    let taken: string | null = null;
    button.addEventListener("click", () => {
      taken = capture.take();
    });
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(taken).toBe("beta gamma");
    // Second take reads live (now cleared) selection
    expect(capture.take()).toBeNull();
    capture.destroy();
  });

  test("captures even when a child handler stops pointerdown propagation", () => {
    const prose = document.createElement("p");
    prose.textContent = "Alpha beta gamma";
    const tools = document.createElement("div");
    tools.className = "passage-bar";
    const button = document.createElement("button");
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    tools.append(button);
    document.body.append(prose, tools);

    const capture = createSelectionActionCapture({
      toolsSelector: ".passage-bar",
      read: (range) => (range ? range.toString() : null),
    });

    selectText(prose.firstChild as Text, 6, 16);
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.getSelection()?.removeAllRanges();

    expect(capture.take()).toBe("beta gamma");
    capture.destroy();
  });

  test("reads live selection directly when activated without a press (e.g. keyboard)", () => {
    const prose = document.createElement("p");
    prose.textContent = "Alpha beta gamma";
    document.body.append(prose);

    const capture = createSelectionActionCapture({
      toolsSelector: "[data-selection-tools]",
      read: (range) => (range ? range.toString() : null),
    });

    selectText(prose.firstChild as Text, 0, 10);
    expect(capture.take()).toBe("Alpha beta");
    capture.destroy();
  });

  test("forgets unused press on click, keydown, pointercancel, and outside pointerdown", () => {
    const prose = document.createElement("p");
    prose.textContent = "Alpha beta gamma";
    const tools = document.createElement("div");
    tools.setAttribute("data-selection-tools", "");
    const button = document.createElement("button");
    tools.append(button);
    document.body.append(prose, tools);

    const capture = createSelectionActionCapture({
      toolsSelector: "[data-selection-tools]",
      read: (range) => (range ? range.toString() : null),
    });
    const text = prose.firstChild as Text;

    // 1. Unused click forgets press
    selectText(text, 0, 5);
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.getSelection()?.removeAllRanges();
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(capture.take()).toBeNull();

    // 2. keydown forgets press and reads live selection
    selectText(text, 0, 5);
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    selectText(text, 6, 10);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(capture.take()).toBe("beta");

    // 3. pointercancel forgets press
    selectText(text, 0, 5);
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.getSelection()?.removeAllRanges();
    button.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true }));
    expect(capture.take()).toBeNull();

    // 4. pointerdown outside tools forgets press
    selectText(text, 0, 5);
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.getSelection()?.removeAllRanges();
    prose.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(capture.take()).toBeNull();

    capture.destroy();
  });
});
