import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { createApi } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";
import { createSetupApi, SOURCES_CHANGED, type Discovery, type SourceKind } from "@/web/data/setup";

const sourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  kind: z.enum(["repo", "vault"]),
  index: z
    .object({
      state: z.string(),
      revision: z.number(),
      error: z.string().nullish(),
      result: z
        .object({
          notes: z.number().nullish(),
          files: z.number().nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

const statusSchema = z.object({
  sources: z.array(sourceSchema),
  home: z.string().optional(),
});

export type RegisteredSource = z.infer<typeof sourceSchema>;

/** Expands a leading `~` or `~/` using the host's reported home directory. */
export function expandHomePath(raw: string, home?: string): string {
  const trimmed = raw.trim();
  if (!home) return trimmed;
  if (trimmed === "~") return home;
  if (trimmed.startsWith("~/")) return `${home}${trimmed.slice(1)}`;
  return trimmed;
}

/**
 * Reads registered repositories and Obsidian vaults from `/api/service/status`,
 * runs on-demand discovery (`/api/service/discover`), and adds/reindexes/removes
 * sources. Outside systems: host service endpoints, focus listener, 2.5 s poll
 * while the Sources page is open.
 */
export function useSourcesPage() {
  const api = useMemo(() => createApi(browserFetch, readBrowserToken()), []);
  const setup = useMemo(() => createSetupApi(browserFetch), []);

  const [sources, setSources] = useState<readonly RegisteredSource[]>([]);
  const [home, setHome] = useState<string | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pathError, setPathError] = useState<{ path: string; message: string } | null>(null);
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [adding, setAdding] = useState<{ path: string; kind?: SourceKind } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const seenIds = useRef<string | undefined>(undefined);
  const autoScanned = useRef(false);

  const postService = useCallback(
    <T>(action: string, schema: z.ZodType<T>, body: object = {}, signal?: AbortSignal) =>
      api.json(`/api/service/${action}`, schema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      }),
    [api],
  );

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const result = await postService("status", statusSchema, {}, signal);
        if (signal?.aborted) return;
        setSources(result.sources);
        setHome(result.home);
        setLoaded(true);
        setStatusError(null);
        const ids = result.sources.map((entry) => entry.id).join(" ");
        if (seenIds.current !== undefined && seenIds.current !== ids) {
          window.dispatchEvent(new Event(SOURCES_CHANGED));
        }
        seenIds.current = ids;
      } catch (err: unknown) {
        if (!signal?.aborted) {
          setStatusError(err instanceof Error ? err.message : "Could not read registered sources.");
          setLoaded(true);
        }
      }
    },
    [postService],
  );

  const discover = useCallback(
    async (deep = false) => {
      setDiscovering(true);
      setActionError(null);
      try {
        const found = await setup.discover(deep);
        setDiscovery(found);
      } catch (err: unknown) {
        setActionError(err instanceof Error ? err.message : "Could not scan for sources.");
      } finally {
        setDiscovering(false);
      }
    },
    [setup],
  );

  useEffect(() => {
    const abort = new AbortController();
    const first = window.setTimeout(() => {
      void refresh(abort.signal);
    });
    const onFocus = () => {
      void refresh(abort.signal);
    };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(abort.signal);
    }, 2500);
    return () => {
      window.clearTimeout(first);
      abort.abort();
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!loaded || statusError || sources.length > 0 || autoScanned.current) return;
    const timer = window.setTimeout(() => {
      if (autoScanned.current) return;
      autoScanned.current = true;
      void discover(false);
    });
    return () => window.clearTimeout(timer);
  }, [loaded, statusError, sources.length, discover]);

  const resolvedHome = discovery?.home ?? home;

  const addSource = useCallback(
    async (path: string, kind?: SourceKind) => {
      const expanded = expandHomePath(path, resolvedHome);
      if (!expanded) return false;
      setAdding({ path: expanded, kind });
      if (!kind) setPathError(null);
      setActionError(null);
      try {
        await setup.add(expanded, kind);
        await refresh();
        return true;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Could not add source.";
        if (kind) setActionError(message);
        else setPathError({ path, message });
        return false;
      } finally {
        setAdding(null);
      }
    },
    [setup, refresh, resolvedHome],
  );

  const reindexSource = useCallback(
    async (id: string) => {
      setBusyId(id);
      setActionError(null);
      try {
        await postService("index", z.unknown(), { source: id });
        await refresh();
      } catch (err: unknown) {
        setActionError(err instanceof Error ? err.message : "Could not reindex vault.");
      } finally {
        setBusyId(null);
      }
    },
    [postService, refresh],
  );

  const removeSource = useCallback(
    async (id: string) => {
      setBusyId(id);
      setActionError(null);
      try {
        await postService("remove", z.unknown(), { source: id });
        await refresh();
      } catch (err: unknown) {
        setActionError(err instanceof Error ? err.message : "Could not remove source.");
      } finally {
        setBusyId(null);
      }
    },
    [postService, refresh],
  );

  return {
    sources,
    home: resolvedHome,
    loaded,
    pathError,
    error: actionError ?? statusError,
    discovery,
    discovering,
    adding,
    clearPathError: () => setPathError(null),
    busyId,
    discover,
    addSource,
    reindexSource,
    removeSource,
  };
}
