import { openDB, type DBSchema } from "idb";
import { StaleFile, type Draft } from "./write-state";
import { Departures } from "./departure";
import type { FolderIO, Mount } from "./folder";

interface Journal extends DBSchema {
  drafts: { key: string; value: Draft };
}
const keyOf = (draft: Draft) => draft.actor + "/" + draft.id;

// The browser companion uses authenticated loopback requests and IndexedDB.
// Desktop supplies the same operations directly from its Rust host.
export async function browserFolder(
  request: (path: string, init: RequestInit) => Promise<Response>,
): Promise<FolderIO> {
  const key = "damai.folder.launch";
  let access = "";
  if (typeof window !== "undefined") {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (fragment.has("access")) {
      access = fragment.get("access")!;
      history.replaceState(history.state, "", location.pathname + location.search);
    } else {
      try {
        access = localStorage.getItem(key) ?? "";
      } catch {
        /* Restricted storage. */
      }
    }
  }
  const send = (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("X-Damai-Access", access);
    return request(path, {
      ...init,
      headers,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  };
  const res = await send("/api/folder", {
    headers: { "X-Damai": "1" },
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok) throw Error("Open the address printed by the Damai folder companion.");
  const mount: Mount = await res.json();
  if (!mount.id || !mount.epoch) throw Error("Missing folder identity.");
  if (access)
    try {
      localStorage.setItem(key, access);
    } catch {
      /* This tab still has access. */
    }
  const db = await openDB<Journal>("damai.folder-drafts." + mount.id, 1, {
    upgrade(db) {
      db.createObjectStore("drafts");
    },
  });
  const departures = new Departures("folder." + mount.id);
  async function call(route: string, body?: Blob | object) {
    const headers = new Headers({
      "X-Damai": "1",
      "X-Damai-Folder": mount.id,
      "X-Damai-Epoch": mount.epoch,
    });
    if (body && !(body instanceof Blob)) headers.set("Content-Type", "application/json");
    const res = await send("/api/folder/" + route, {
      method: body instanceof Blob ? "PUT" : body ? "POST" : "GET",
      body: body instanceof Blob ? body : JSON.stringify(body),
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 409) throw new StaleFile();
    if (!res.ok)
      throw Error(
        "Folder operation failed (" + res.status + "). Check the companion and file permissions.",
      );
    return res;
  }
  return {
    mount,
    departures,
    async changes(after, rescan) {
      return (await call("changes?after=" + after + (rescan ? "&rescan=1" : ""))).json();
    },
    async commit(entry, revision) {
      return (await call("commit", { entry, revision })).json();
    },
    async read(digest) {
      return (await call("blob/" + digest)).blob();
    },
    async stage(digest, blob) {
      await call("blob/" + digest, blob);
    },
    async saveDraft(draft) {
      const tx = db.transaction("drafts", "readwrite");
      const put = tx.store.put(draft, keyOf(draft));
      tx.commit?.();
      await Promise.all([put, tx.done]);
    },
    drafts: () => db.getAll("drafts"),
    draft: (actor, id) => db.get("drafts", actor + "/" + id),
    async retire(draft) {
      const tx = db.transaction("drafts", "readwrite");
      const saved = await tx.store.get(keyOf(draft));
      if (saved && (saved.token === draft.token || (saved.order ?? 0) < (draft.order ?? 0)))
        await tx.store.delete(keyOf(draft));
      await tx.done;
    },
    close: () => db.close(),
  };
}
