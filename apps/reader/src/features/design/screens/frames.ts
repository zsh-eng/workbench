import type { ReaderTheme } from "@/types/reader.types";

/**
 * The Screens page and its frames share this: the devices, the screens and
 * their states, and the stage each frame follows. A frame reads them from
 * its address when it starts, then from the page's messages, so a change
 * does not reload it. See docs/DESIGN.md.
 *
 * A frame loads this before the app's modules, which must wait until its
 * runtime is in place (frame/boot.tsx), so it imports only types.
 */

/** The devices a frame can be, in CSS px. */
export const DEVICES = {
  phone: { label: "Phone", width: 390, height: 844 },
  tablet: { label: "Tablet", width: 820, height: 1180 },
  desktop: { label: "Desktop", width: 1280, height: 800 },
} as const;

export type DeviceId = keyof typeof DEVICES;

/**
 * Reader's papers, day papers first, each with the paper it pairs with: a
 * day paper's night, and a night paper's day, as Appearance pairs them.
 */
export const PAPERS = [
  { id: "light", partner: "dark" },
  { id: "flexoki-light", partner: "flexoki-dark" },
  { id: "dark", partner: "light" },
  { id: "night", partner: "light" },
  { id: "flexoki-dark", partner: "flexoki-light" },
] as const satisfies readonly { id: ReaderTheme; partner: ReaderTheme }[];

/** The paper that `paper` pairs with. */
export function partnerOf(paper: ReaderTheme): ReaderTheme {
  return PAPERS.find((entry) => entry.id === paper)?.partner ?? "dark";
}

/** Where a frame's books come from. */
export type FrameData = "sample" | "empty" | "yours";

/** What a frame follows on the stage. The device is the frame's own size. */
export interface FrameStage {
  paper: ReaderTheme;
  /** The reading text's size, in px; null leaves the app's own. */
  size: number | null;
  data: FrameData;
}

/** The page tells a frame its stage. */
export interface FrameStageMessage {
  type: "design:stage";
  stage: FrameStage;
}

/**
 * The screens a frame runs, each the app's own at its own address, and
 * the states it can be put in. The first state is where it starts.
 */
export const SCREENS = {
  library: {
    route: "/",
    states: [
      "shelf",
      "search",
      "one-book",
      "menu",
      "preview",
      "empty",
      "adding",
      "arrived",
      "not-a-book",
      "no-room",
      "offline",
      "no-match",
    ],
  },
  reader: {
    route: "/reader/:book",
    states: ["page", "selection", "contents", "search", "bars-hidden"],
  },
  home: { route: "/", states: ["new-reader"] },
  account: { route: "/", states: ["signed-in", "signed-out"] },
  highlights: {
    route: "/highlights",
    states: ["all", "one-ink", "empty", "books", "passages", "recent"],
  },
  sessions: {
    route: "/reading-sessions",
    states: ["month", "first-week", "empty", "timeline", "books"],
  },
  settings: { route: "/settings", states: ["paper", "type", "page"] },
  arrival: { route: "/", states: ["arrive"] },
} as const;

export type ScreenId = keyof typeof SCREENS;
/** Preserve existing /frame/sessions links while exposing all three Journal views. */
export function screenRoute(screen: ScreenId, state: string, book: string | null) {
  if (screen === "highlights") {
    if (state === "books" || state === "passages" || state === "recent")
      return "/highlights?view=" + state;
    if (state === "one-ink") return "/highlights?view=passages&colors=yellow";
  }
  if (screen === "sessions" && state === "timeline") return "/journal";
  if (screen === "sessions" && state === "books") return "/journal?view=books";
  return SCREENS[screen].route.replace(":book", book ?? "elements-walden");
}

export type ScreenState<Screen extends ScreenId> = (typeof SCREENS)[Screen]["states"][number];

/** The specimens a frame can show alone: parts of the Reader on a still page. */
export const SPECIMEN_IDS = ["chrome", "sheets", "feedback"] as const;
export type SpecimenId = (typeof SPECIMEN_IDS)[number];

export function isScreenId(value: string | undefined): value is ScreenId {
  return value !== undefined && Object.hasOwn(SCREENS, value);
}

/** A frame's address: its screen or specimen, its state and its stage. */
export function frameSrc(frame: ScreenId | SpecimenId, state: string, stage: FrameStage) {
  const query = new URLSearchParams({
    state,
    paper: stage.paper,
    data: stage.data,
  });
  if (stage.size !== null) query.set("size", String(stage.size));
  return `/design/frame/${frame}?${query}`;
}

/**
 * The stage in a frame's address. What it lacks or cannot be, the app's
 * own settings decide: Light, and Reader's default size.
 */
export function readFrameStage(search: string): FrameStage {
  const query = new URLSearchParams(search);
  const paper = PAPERS.find((entry) => entry.id === query.get("paper"));
  const size = Number(query.get("size"));
  const data = query.get("data");
  return {
    paper: paper?.id ?? "light",
    size: Number.isFinite(size) && size > 0 ? size : null,
    data: data === "empty" || data === "yours" ? data : "sample",
  };
}
