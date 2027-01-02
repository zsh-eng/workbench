import type { FolderIO, Mount } from "./vault/folder";
import type { Workspace } from "./shell/workspace";
import { StaleFile } from "./vault/write-state";

export const desktop = import.meta.env.MODE === "desktop";

type Invoke = <T>(
  command: string,
  args?: object,
  options?: { headers: Record<string, string> },
) => Promise<T>;
declare global {
  interface Window {
    __TAURI__?: { core: { invoke: Invoke } };
    damaiQuit?: () => void;
    damaiShortcut?: (code: "KeyW" | "Comma") => void;
  }
}
const invoke: Invoke = async (command, args, options) => {
  if (!window.__TAURI__) throw Error("Open this build in Damai Desktop.");
  try {
    return await window.__TAURI__.core.invoke(command, args, options);
  } catch (e) {
    if (e === "stale") throw new StaleFile();
    throw Error(String(e));
  }
};

// File IPC currently transfers one buffer per request. Refuse an oversized
// archive before allocating the buffer, including on WebKit with low memory.
export function checkCopySize(bytes: number) {
  if (bytes > 128 * 1024 * 1024)
    throw Error("Desktop exports are limited to 128 MiB. Copy larger folders in Finder.");
}
export async function saveCopy(blob: Blob, name: string, signal?: AbortSignal) {
  checkCopySize(blob.size);
  const data = await blob.arrayBuffer();
  signal?.throwIfAborted();
  return invoke<boolean>("save_copy", data, {
    headers: { "x-damai-name": encodeURIComponent(name) },
  });
}

export const currentFolder = () => invoke<Mount | null>("current");
export const pickFolder = () => invoke<Mount | null>("pick");

// A mount token fences late requests from a previous workspace. Rust owns
// the selected path. Only vault-relative entries cross the bridge.
export function desktopFolder(mount: Mount): FolderIO {
  const epoch = mount.epoch;
  // Async Tauri commands can arrive out of order. A retirement must never
  // overtake a pending write for the same editor.
  let pending = Promise.resolve();
  function update(action: string, draft: object) {
    const next = pending.then(() => invoke<void>("journal", { epoch, action, draft }));
    pending = next.catch(() => {});
    return next;
  }
  return {
    mount,
    changes: (after, rescan) => invoke("changes", { epoch, after, rescan }),
    commit: (entry, revision) => invoke("commit", { epoch, entry, revision }),
    read: async (digest) => new Blob([await invoke<ArrayBuffer>("blob", { epoch, digest })]),
    async stage(digest, file) {
      const actual = await invoke<string>("stage", await file.arrayBuffer(), {
        headers: { "x-damai-epoch": epoch },
      });
      if (digest !== actual) throw Error("Attachment checksum mismatch");
    },
    drafts: () => invoke("journal", { epoch, action: "list", draft: null }),
    draft: (actor, id) => invoke("journal", { epoch, action: "get", draft: { actor, id } }),
    saveDraft: (draft) => update("save", draft),
    retire: (draft) => update("retire", draft),
    close() {},
  };
}

let leaving = false;
async function leave(w: Workspace, pick: boolean) {
  if (leaving) return;
  leaving = true;
  const root = document.getElementById("app")!;
  root.inert = true;
  try {
    if (w.state.transfer) throw Error("Finish the file transfer first.");
    await w.documents.flush();
    w.persist();
    if (pick) {
      if (!(await pickFolder())) {
        leaving = false;
        root.inert = false;
        return;
      }
      location.reload();
    } else await invoke("finish");
  } catch (e) {
    w.error(e);
    leaving = false;
    root.inert = false;
  }
}
export const changeFolder = (w: Workspace) => leave(w, true);
export function attachDesktop(w: Workspace) {
  window.damaiShortcut = (code) => {
    if (leaving) return;
    const target = document.activeElement ?? document;
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        metaKey: true,
        code,
        key: code === "KeyW" ? "w" : ",",
      }),
    );
  };
  window.damaiQuit = () => void leave(w, false);
}
