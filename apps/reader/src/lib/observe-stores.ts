import { subscribeChanges } from "@zsh-eng/local-sync/indexed";
import { syncV2Db } from "./sync-v2/db";
import { useEffect, useEffectEvent, useState } from "react";

// Subscribe before the initial read. Ignore a stale result if another tab
// commits while an earlier query is still loading.
export function observeStores<T>(
  stores: readonly string[],
  read: () => Promise<T>,
  next: (value: T) => void,
) {
  let revision = 0;
  async function refresh() {
    const started = ++revision;
    try {
      const value = await read();
      if (started === revision) next(value);
    } catch (error) {
      if (started === revision) console.error("Reader storage refresh failed", error);
    }
  }
  const stop = subscribeChanges(syncV2Db.name, (changed) => {
    if (stores.some((name) => changed.includes(name))) void refresh();
  });
  void refresh();
  return () => {
    revision++;
    stop();
  };
}

export function useStoreQuery<T>(
  stores: readonly string[],
  read: () => Promise<T>,
  key = "",
  initial?: T,
) {
  const [value, setValue] = useState(initial);
  const query = useEffectEvent(read);
  const names = stores.join(",");
  useEffect(() => observeStores(names.split(","), () => query(), setValue), [names, key]);
  return value;
}
