// Only the runtime, this folder's own modules and types load before the
// runtime is in place: even a type module can load the database (see below).
import {
  configureLabRuntime,
  type LabAccount,
} from "@/features/sync-lab/runtime";
import type { FileRemoteApi } from "@/lib/files/file-remote-api";
import type { SyncV2Remote } from "@/lib/sync-v2/sync";
import type { Root } from "react-dom/client";
import {
  isScreenId,
  PAPERS,
  readFrameStage,
  SCREENS,
  type FrameData,
  type ScreenId,
} from "../frames";
import { accountFor, cell, type Cell } from "./account";
import { DATABASE_PREFIX, holdDatabase, sweepDatabases } from "./sweep";

/**
 * A Design frame starts here, before any module of the app loads: the app's
 * databases and services are made when their modules load, so the frame's
 * own runtime must be in place first (see features/sync-lab/runtime.ts).
 * `@/types/reader.types` loads `@/lib/db`, so it is imported here as a
 * type only.
 *
 * - Its database is `design-frame-<uuid>`, new for each frame. A Web Lock
 *   holds the name while the frame lives; the frame deletes it when it
 *   goes, and the Screens page and the next frame delete any whose lock is
 *   free (sweep.ts).
 * - Its storage is in memory, so settings and the remembered account
 *   change nothing of the visitor's.
 * - Sync and files go to a server in the frame's memory. No request leaves
 *   the frame, and the app's API client refuses to send one.
 * - Its account is the sample reader, or nobody, as the screen needs. With
 *   Yours, it is the account this device remembers (load.ts), and only on
 *   a page of this site.
 */

/** `localStorage` for one frame, in memory. */
class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
}

/**
 * True when the page around the frame is this site's own, or there is
 * none. Only such a page can show Yours: a frame on another site shows the
 * sample (public/_headers also keeps other sites from framing it).
 */
function onOwnPage(): boolean {
  try {
    return window.parent.location.origin === location.origin;
  } catch {
    return false;
  }
}

/** What the driver needs of the frame's start. */
export interface FrameStart {
  frame: string;
  screen: ScreenId | null;
  state: string;
  data: FrameData;
  deviceId: string;
  account: Cell<LabAccount>;
  online: Cell<boolean>;
  /** The book the Reader opens, once the frame's books are in. */
  readerBookId: string | null;
}

/**
 * A frame stays inside its frame. The page it sits on is the visitor's:
 * - focus moves into a frame only once the visitor is in it, so a menu
 *   that opens in a frame takes no keyboard from the page;
 * - a scroll into view scrolls the frame's own box, not the page's.
 *   A browser that cannot keep it to the frame's box scrolls at once,
 *   and the page is put back where it was.
 */
function keepToFrame() {
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (this: HTMLElement, options) {
    if (!document.hasFocus()) return;
    focus.call(this, options);
  };

  let nearest = false;
  document.createElement("div").scrollIntoView({
    get container() {
      nearest = true;
      return "nearest";
    },
  } as ScrollIntoViewOptions);
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (
    this: Element,
    arg?: boolean | ScrollIntoViewOptions,
  ) {
    const options: ScrollIntoViewOptions =
      typeof arg === "object"
        ? arg
        : { block: arg === false ? "end" : "start" };
    if (nearest) {
      scrollIntoView.call(this, {
        ...options,
        container: "nearest",
      } as ScrollIntoViewOptions);
      return;
    }
    const page = window.parent;
    const held: [Element, number, number][] = [];
    for (
      let box = window.frameElement?.parentElement ?? null;
      box;
      box = box.parentElement
    )
      held.push([box, box.scrollTop, box.scrollLeft]);
    const [x, y] = [page.scrollX, page.scrollY];
    scrollIntoView.call(this, { ...options, behavior: "instant" });
    for (const [box, top, left] of held) {
      box.scrollTop = top;
      box.scrollLeft = left;
    }
    page.scrollTo(x, y);
  };
}

export async function bootDesignFrame(root: Root): Promise<void> {
  keepToFrame();
  const frame = location.pathname.split("/")[3] ?? "";
  const screen = isScreenId(frame) ? frame : null;
  const query = new URLSearchParams(location.search);
  const state = query.get("state") ?? (screen ? SCREENS[screen].states[0] : "");
  const address = readFrameStage(location.search);
  const stage =
    address.data === "yours" && !onOwnPage()
      ? { ...address, data: "sample" as const }
      : address;

  const databaseName = DATABASE_PREFIX + crypto.randomUUID();
  await holdDatabase(databaseName);
  void sweepDatabases(databaseName).catch(() => {});

  // The frame's paper and size from its first frame, as saved settings: the
  // app reads them as a reader's own, and pairs the paper with its day or
  // night partner as it does an older build's single theme.
  const storage = new MemoryStorage();
  storage.setItem(
    "epub-reader-settings",
    JSON.stringify({
      theme: stage.paper,
      ...(stage.size ? { fontSize: stage.size } : {}),
    }),
  );
  // The public app: the frame shows no debug tools, whatever this site's.
  storage.setItem("reader-debug-enabled-v1", "false");
  // index.html set this site's own paper on the page.
  const page = document.documentElement;
  page.classList.remove(...PAPERS.map((paper) => paper.id));
  page.classList.add(stage.paper);

  const deviceId = `design-${crypto.randomUUID()}`;
  const account = cell(accountFor(screen, state));
  const online = cell(!(screen === "library" && state === "offline"));

  // Sync and files reach a server in this frame's memory. Its module loads
  // with start.tsx, after the runtime is in place, as every module of the
  // app does.
  type Server = SyncV2Remote & { files: FileRemoteApi };
  let server: Promise<Server> | null = null;
  const remote = () =>
    (server ??= import("./start").then(({ frameServer }) => frameServer()));
  const syncRemote: SyncV2Remote = {
    pull: async (...args) => (await remote()).pull(...args),
    push: async (...args) => (await remote()).push(...args),
  };
  const fileRemote: FileRemoteApi = {
    put: async (...args) => (await remote()).files.put(...args),
    get: async (...args) => (await remote()).files.get(...args),
    list: async () => (await remote()).files.list(),
    delete: async (...args) => (await remote()).files.delete(...args),
  };

  configureLabRuntime({
    databaseName,
    deviceId,
    storage,
    syncRemote,
    fileRemote,
    isOnline: online.get,
    subscribeOnline: online.subscribe,
    autoSync: () => true,
    subscribeAutoSync: () => () => {},
    now: () => Date.now(),
    account: account.get,
    subscribeAccount: account.subscribe,
  });

  const start: FrameStart = {
    frame,
    screen,
    state,
    data: stage.data,
    deviceId,
    account,
    online,
    readerBookId: null,
  };
  // The app, and the rest of the start (start.tsx).
  const { startFrame } = await import("./start");
  root.render(await startFrame({ start, stage, storage, databaseName }));
}
