import { useEffect, useState } from "react";
import type { Database } from "@zsh-eng/local-sync/indexed";

// Ignore a stale result if the key changed or another commit started a newer read.
export function useStored<T>(
  db: Database,
  store: string,
  read: () => Promise<T> | undefined,
  key?: string,
) {
  const [result, setResult] = useState<{ key?: string; value?: T; error?: unknown }>();
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      const id = ++generation;
      void read()?.then(
        (value) => {
          if (id === generation) setResult({ key, value });
        },
        (error) => {
          if (id === generation) setResult({ key, error });
        },
      );
    };
    const stop = db.subscribe(store, refresh);
    refresh();
    return () => {
      generation++;
      stop();
    };
  }, [db, store, read, key]);
  if (result?.key !== key) return;
  if (result?.error) throw result.error;
  return result?.value;
}
