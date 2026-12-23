import { useMemo, useSyncExternalStore } from "react";
import type { Annotation } from "../annotations";
import type { Sample } from "./Study";

// The disconnected study never opens a sync session. Keep the account preview
// in this tab and the private file on this browser, separate from real notes.
function studyStore(
  scope: string | null,
  { id, url }: Pick<Sample, "id" | "url">,
) {
  const key = "arctic:study:marks:" + scope + ":" + id;
  const storage = () => (scope === "offline" ? localStorage : sessionStorage);
  const changed = "arctic:study:marks-changed";
  let raw: string | null | undefined;
  let items: Annotation[] = [];
  function snapshot() {
    if (scope === null) return items;
    try {
      const value = storage().getItem(key);
      if (value !== raw) {
        const parsed = JSON.parse(value ?? "[]");
        if (Array.isArray(parsed)) {
          items = parsed.filter(
            (a) =>
              a?.articleURL === url &&
              typeof a.quote?.exact === "string" &&
              typeof a.note === "string",
          );
          raw = value;
        }
      }
    } catch {
      /* A blocked store can still display the reading copy. */
    }
    return items;
  }
  function subscribe(listener: () => void) {
    if (scope === null) return () => {};
    const notify = (event: Event) => {
      if (
        event instanceof StorageEvent
          ? event.key === key || !event.key
          : (event as CustomEvent).detail === key
      )
        listener();
    };
    // A local WebKit file may share storage without sending storage
    // events. Check on return and before interacting with the copy.
    const file = location.protocol === "file:";
    if (file) window.addEventListener("pointerdown", listener, true);
    window.addEventListener("focus", listener);
    window.addEventListener("storage", notify);
    window.addEventListener(changed, notify);
    return () => {
      if (file) window.removeEventListener("pointerdown", listener, true);
      window.removeEventListener("focus", listener);
      window.removeEventListener("storage", notify);
      window.removeEventListener(changed, notify);
    };
  }
  async function save(item: Annotation) {
    const next = snapshot().filter((a) => a.id !== item.id);
    if (!item.deletedAt) next.push(item);
    next.sort((a, b) => (a.quote?.start ?? 0) - (b.quote?.start ?? 0));
    try {
      storage().setItem(key, JSON.stringify(next));
    } catch {
      throw new Error("Could not save this highlight in browser storage.");
    }
    window.dispatchEvent(new CustomEvent(changed, { detail: key }));
  }
  async function edit(item: Annotation, fields: Partial<Annotation>) {
    const current = snapshot().find((a) => a.id === item.id);
    if (current) await save({ ...current, ...fields, updatedAt: Date.now() });
  }
  return { snapshot, subscribe, save, edit };
}

export function useStudyHighlights(scope: string | null, sample: Sample) {
  const { id, url } = sample;
  const store = useMemo(() => studyStore(scope, { id, url }), [scope, id, url]);
  const annotations = useSyncExternalStore(store.subscribe, store.snapshot);
  return { annotations, save: store.save, edit: store.edit };
}

export function previewAnnotations(articles: Sample[]) {
  return articles.flatMap((a) => studyStore("offline", a).snapshot());
}
