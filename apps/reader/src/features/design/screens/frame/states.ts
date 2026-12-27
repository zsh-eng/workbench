import { activity } from "@/lib/background-activity";
import { appArrivals } from "@/lib/book-arrivals";
import type { ScreenId } from "../frames";
import { arrivingBooks } from "./arrivals";
import type { FrameStart } from "./boot";
import { ARRIVING, notABook } from "./books";

/**
 * Puts a frame's screen in a state as a reader would: the keys, clicks and
 * files the screen's own controls take. Nothing here changes the app; a
 * state the controls cannot reach is reached through what the app reads,
 * the frame's books (load.ts) or a file (see "no-room").
 */

export interface FrameTools {
  importFiles: (files: readonly File[]) => Promise<void>;
}

export interface StateRequest {
  screen: ScreenId;
  state: string;
  nonce: number;
  start: FrameStart;
  tools: FrameTools;
  signal: { readonly cancelled: boolean };
}

/** A task later: the screen has rendered what it was given. */
const later = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The first element that matches, once it is there; null after `ms`. */
export async function waitFor<T extends Element>(
  find: () => T | null | undefined,
  signal: StateRequest["signal"],
  ms = 8000,
): Promise<T | null> {
  const until = performance.now() + ms;
  while (!signal.cancelled && performance.now() < until) {
    const found = find();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

/** A key, as the keyboard sends it to the focused element or the page. */
export function press(key: string, target: Element | Document = document) {
  const init = { key, bubbles: true, cancelable: true };
  target.dispatchEvent(new KeyboardEvent("keydown", init));
  target.dispatchEvent(new KeyboardEvent("keyup", init));
}

/** Words typed into the focused field, as the keyboard types them. */
export function type(field: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  set.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const searchField = () => document.querySelector<HTMLInputElement>('input[type="search"]');

/** The Library's search, opened with "/" and given words, or closed. */
async function search(words: string | null, signal: StateRequest["signal"]) {
  const open = searchField();
  if (words === null) {
    if (open) {
      type(open, "");
      press("Escape", open);
    }
    return;
  }
  // The Library reveals itself once its books and covers are in.
  await waitFor(() => document.querySelector('[aria-busy="false"] h1'), signal);
  if (!open) press("/");
  const field = await waitFor(searchField, signal);
  if (field) type(field, words);
}

/** A file that the disk has no room for, as the browser reports it. */
class NoRoomFile extends File {
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(new DOMException("The disk is full.", "QuotaExceededError"));
  }
}

/**
 * The screen's arriving books, chosen as files. Several are held part way:
 * the queue stops once the first is in, so the rest stay on their way.
 */
async function arrive(request: StateRequest) {
  const { screen, state, signal, tools } = request;
  const ids = ARRIVING[`${screen}:${state}`] ?? [];
  const files = await arrivingBooks(ids);
  if (signal.cancelled || !files.length) return;
  if (files.length > 1) {
    const stop = appArrivals.subscribe(() => {
      if (!appArrivals.getSnapshot().some((record) => record.bookId)) return;
      activity.pause();
      stop();
    });
  }
  void tools.importFiles(files);
}

async function library(request: StateRequest) {
  const { state, signal, tools } = request;
  const overlay = document.querySelector('[role="menu"],[data-cover-preview]');
  if (overlay) {
    press("Escape", overlay);
    await waitFor(() => (overlay.isConnected ? null : document.body), signal);
  }
  if (signal.cancelled) return;
  await search(state === "search" ? "time" : state === "no-match" ? "Tolstoy" : null, signal);
  if (state === "menu" || state === "preview") {
    const link = await waitFor(
      () =>
        document.querySelector<HTMLAnchorElement>('[data-cover-item] a[aria-keyshortcuts="Space"]'),
      signal,
    );
    if (!link || signal.cancelled) return;
    if (state === "preview") press(" ", link);
    else {
      const rect = link.getBoundingClientRect();
      link.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: rect.left + 40,
          clientY: rect.top + 56,
        }),
      );
    }
  }
  if (state === "arrived" || state === "adding") await arrive(request);
  if (state === "not-a-book") void tools.importFiles([notABook()]);
  if (state === "no-room")
    void tools.importFiles([
      new NoRoomFile(["no room"], "walden.epub", {
        type: "application/epub+zip",
      }),
    ]);
}

/** True for an element a reader can see and reach. */
const reachable = (element: Element) =>
  !element.closest("[inert], [aria-hidden='true']") && element.getClientRects().length > 0;

/** The button a reader would press: by its name, or by its words. */
function button(name: string) {
  return [...document.querySelectorAll("button")].find(
    (element) =>
      (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name &&
      reachable(element),
  );
}

/** The sheet on top, if one is open. */
const openSheet = () =>
  [...document.querySelectorAll('[role="dialog"]')].filter(reachable).at(-1) ?? null;

/** Presses the button named `name`, once it is there. */
async function pressButton(name: string, signal: StateRequest["signal"]) {
  const found = await waitFor(() => button(name), signal);
  found?.click();
  return found;
}

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A range over `phrase` in `root`'s text. The Reader sets each line apart
 * and breaks words with a hyphen, so a hyphen may stand between letters.
 */
function rangeOver(root: Element, phrase: string): Range | null {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const text = nodes.map((node) => node.data).join("");
  const pattern = new RegExp(Array.from(phrase).map(escapePattern).join("[-\\u00ad]?"));
  const match = pattern.exec(text);
  if (!match) return null;
  // A start takes the node its first letter is in, not the end of the one
  // before: the Reader reads a place only inside a line's text.
  const at = (index: number, side: "start" | "end") => {
    let offset = index;
    for (const node of nodes) {
      const length = node.data.length;
      if (side === "start" ? offset < length : offset <= length) return { node, offset };
      offset -= length;
    }
    return null;
  };
  const start = at(match.index, "start");
  const end = at(match.index + match[0].length, "end");
  if (!start || !end) return null;
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range;
}

/** The Reader's top bar, up or away: a window's, or a phone's. */
const BARS_SHOWN = 'header[aria-hidden="false"], header[data-reader-bar-shown]';
const BARS_HIDDEN =
  'header[aria-hidden="true"], header[data-reader-header="mobile"]:not([data-reader-bar-shown])';

/**
 * The Reader's bars, shown or put away as the device does it: a pointer
 * comes to the top of a window, or a finger taps the middle of a phone's
 * page. The Reader takes a pointer only where the device can hover.
 */
async function setBars(shown: boolean, signal: StateRequest["signal"]) {
  for (let attempt = 0; attempt < 12 && !signal.cancelled; attempt += 1) {
    const rail = document.querySelector('[data-reader-chrome-rail="top"]');
    const now = !!document.querySelector(BARS_SHOWN);
    // A pointer that comes to the top keeps the bars up; a tap toggles them.
    if (now === shown && (attempt > 0 || !rail)) return;
    if (rail) {
      rail.dispatchEvent(
        new PointerEvent(shown ? "pointerover" : "pointerout", {
          bubbles: true,
        }),
      );
    } else {
      const [x, y] = [innerWidth / 2, innerHeight / 2];
      const touch = {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "touch",
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
      };
      const target = document.elementFromPoint(x, y);
      target?.dispatchEvent(new PointerEvent("pointerdown", touch));
      target?.dispatchEvent(new PointerEvent("pointerup", touch));
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

/** True once the frame's Reader has laid out its pages. */
let laidOut = false;

/** Passages to select, in order: the first on the page is chosen. */
const SELECTIONS = [
  "Books, the oldest and the best, stand naturally and rightfully on the shelves of every cottage.",
  "Two thousand summers have imparted to the monuments of Grecian literature",
  "Two thousand summers",
];

/**
 * The Reader at its page: its bars, as a pointer at the top shows them,
 * or none; a passage selected, as a mouse selects it; or its tools open
 * at Contents or Search.
 */
async function reader(request: StateRequest) {
  const { state, signal } = request;
  const page = await waitFor(
    () => document.querySelector('[data-reader-spread-layer="current"] [data-reader-page-content]'),
    signal,
    15000,
  );
  if (!page || signal.cancelled) return;
  // The bars stay up while the pages are laid out, and take no pointer.
  // Once laid out, they go, and a pointer at the top brings them back.
  if (!laidOut) {
    laidOut = !!(await waitFor(() => document.querySelector(BARS_HIDDEN), signal, 15000));
  }
  if (signal.cancelled) return;

  // Back to the page alone: no selection, no tools.
  if (!window.getSelection()?.isCollapsed) {
    window.getSelection()?.removeAllRanges();
    await new Promise((resolve) => setTimeout(resolve, 80));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }
  // A window's tools close with their button; a phone's sheets with Escape.
  button("Close reader tools")?.click();
  for (let sheet = openSheet(); sheet && !signal.cancelled; sheet = openSheet()) {
    press("Escape", sheet);
    const closed = await waitFor(() => (openSheet() === sheet ? null : sheet), signal, 1500);
    if (!closed) break;
  }

  await setBars(state !== "bars-hidden", signal);
  if (state === "selection") {
    const layer = document.querySelector('[data-reader-spread-layer="current"]');
    const range = layer ? SELECTIONS.map((phrase) => rangeOver(layer, phrase)).find(Boolean) : null;
    if (!range) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // The release comes after the selection has changed, as a mouse's does:
    // a change after the release would set the selection aside again.
    await new Promise((resolve) => setTimeout(resolve, 80));
    if (signal.cancelled) return;
    range.endContainer.parentElement?.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, detail: 1 }),
    );
  }
  if (state === "contents" || state === "search") {
    await pressButton("Open reader tools", signal);
    await pressButton(state === "contents" ? "Contents" : "Search book", signal);
  }
  if (state === "search") {
    const field = await waitFor(
      () => document.querySelector<HTMLInputElement>('input[aria-label="Search this book"]'),
      signal,
    );
    if (field) type(field, "books");
  }
}

const SETTINGS_SECTIONS: Record<string, string> = {
  paper: "Paper",
  type: "Type",
  page: "Page",
};

/** Settings at a section, as its rail goes there. */
async function settings(request: StateRequest) {
  await pressButton(SETTINGS_SECTIONS[request.state] ?? "Paper", request.signal);
}

/** The account menu, open. */
async function account(request: StateRequest) {
  const { signal } = request;
  const trigger = await waitFor(
    () =>
      [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Account"]')].find(
        reachable,
      ),
    signal,
  );
  if (!trigger || signal.cancelled) return;
  if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
}

/** Puts the frame's screen in `state`. */
export async function putInState(request: StateRequest): Promise<void> {
  await later();
  if (request.signal.cancelled) return;
  switch (request.screen) {
    case "library":
      return library(request);
    case "reader":
      return reader(request);

    case "settings":
      return settings(request);
    case "account":
      return account(request);
    case "arrival":
      return arrive(request);
    case "home":
    case "highlights":
    case "sessions":
      return;
  }
}
