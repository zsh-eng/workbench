import { useEffect, useEffectEvent, useState } from "react";
import type { CommandPalettePlugin } from "@/v2/primitives/CommandPalette";

/** Remote results belong to one scope and query. A late answer must never
 * become the target of Enter after the reader has typed something else. */
export function useRemoteRows(plugin: CommandPalettePlugin | undefined, query: string) {
  const scope = plugin?.load ? plugin.id : undefined;
  const load = useEffectEvent((signal: AbortSignal) => plugin!.load!(query, signal));
  const [lastCount, setLastCount] = useState(0);
  const [answer, setAnswer] = useState<{
    scope: string;
    query: string;
    rows?: ReturnType<CommandPalettePlugin["items"]>;
    status?: string;
  }>();
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const { signal } = controller;
    const slow = setTimeout(
      () => setAnswer({ scope, query, status: "Searching local sessions…" }),
      400,
    );
    const start = setTimeout(
      () => {
        void load(signal).then(
          (rows) => {
            clearTimeout(slow);
            if (!signal.aborted) {
              setLastCount(rows.length);
              setAnswer({ scope, query, rows });
            }
          },
          () => {
            clearTimeout(slow);
            if (!signal.aborted)
              setAnswer({ scope, query, status: "Could not search local sessions. Try again." });
          },
        );
      },
      query ? 100 : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(start);
      clearTimeout(slow);
    };
  }, [scope, query]);
  const answerForQuery =
    answer && answer.scope === scope && answer.query === query ? answer : undefined;
  return { answerForQuery, lastCount, reset: () => setAnswer(undefined) };
}
