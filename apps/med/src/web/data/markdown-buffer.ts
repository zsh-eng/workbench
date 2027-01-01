import type { FileRead, FileWrite } from "../../shared/local-file";

// A file can be covered, unmounted, then opened again during a write. Keep
// the pending text and serialize saves per source, including across tabs in
// Med's window. The host checks the identity again on every write.
function guard(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
const pending = new Map<string, ReturnType<typeof buffer>>();
export function markdownBuffer(file: FileRead, write: FileWrite) {
  const key = "med:live-note:" + JSON.stringify([file.source, file.path]);
  return pending.get(key) ?? buffer(key, file, write);
}

function buffer(key: string, file: FileRead, write: FileWrite) {
  let text = file.text ?? "";
  let error = "";
  let base = file.identity;
  function retain() {
    pending.set(key, api);
    if (typeof window !== "undefined") window.addEventListener("beforeunload", guard);
  }
  function release() {
    if (pending.get(key) !== api) return;
    pending.delete(key);
    if (!pending.size && typeof window !== "undefined")
      window.removeEventListener("beforeunload", guard);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const f of listeners) f();
  };
  function persist() {
    try {
      if (text === file.text && !sending) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({ text, identity: base }));
    } catch {
      /* The in-memory draft survives switching documents. */
    }
  }
  const changed =
    "Changed on disk. Your draft is kept here. Copy your edits before discarding them.";
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof saved?.text === "string" && saved.text !== text) {
      text = saved.text;
      if (saved.identity !== file.identity) {
        base = saved.identity;
        error = changed;
      }
    }
  } catch {
    /* Storage may be unavailable. */
  }
  function schedule() {
    clearTimeout(timer);
    if (!error) timer = setTimeout(() => void flush(), 350);
  }
  function flush(): Promise<void> {
    clearTimeout(timer);
    if (sending) return sending;
    if (error || text === file.text) {
      settle();
      return Promise.resolve();
    }
    sending = Promise.resolve().then(async () => {
      try {
        while (text !== file.text) {
          const next = text;
          const result = await write(file, next);
          if (result.text !== next) throw Error("Saved text differs from the draft.");
          file = result;
          base = result.identity;
        }
      } catch (e) {
        error =
          e && typeof e === "object" && "status" in e && e.status === 409
            ? changed
            : "Draft kept. " + (e instanceof Error ? e.message : "Could not save.");
      } finally {
        sending = undefined;
        settle();
      }
    });
    return sending;
  }
  function settle() {
    persist();
    if (text === file.text && !sending) {
      error = "";
      base = file.identity;
      release();
    }
    emit();
  }
  const api = {
    get text() {
      return text;
    },
    get error() {
      return error;
    },
    get dirty() {
      return text !== file.text || !!sending;
    },
    subscribe(f: () => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    edit(value: string) {
      text = value;
      retain();
      persist();
      schedule();
      emit();
    },
    flush,
    get conflict() {
      return error === changed;
    },
    retry() {
      if (error !== changed) error = "";
      return flush();
    },
    discard() {
      if (sending || !error) return;
      text = file.text ?? "";
      base = file.identity;
      error = "";
      settle();
    },
    observe(next: FileRead) {
      if (next.identity === file.identity || sending) return;
      if (text !== file.text) {
        file = next;
        if (text === file.text) {
          settle();
          return;
        }
        error = changed;
        emit();
        return;
      }
      file = next;
      base = next.identity;
      text = file.text ?? "";
      emit();
    },
  };
  if (text !== file.text) {
    retain();
    schedule();
  }
  return api;
}
