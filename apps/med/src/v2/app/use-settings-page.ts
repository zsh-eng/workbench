import { useEffect, useState } from "react";
import type { GrafanaSite } from "@/shared/charts";
import { createApi, openInHostsSchema, type OpenInHosts } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { grafanaSites } from "@/web/data/charts";
import { browserFetch } from "@/web/data/live";
import { createSetupApi, type SetupStatus } from "@/web/data/setup";
import { startSettingsFile, useSettingsFile } from "@/web/data/settings-file";

// The reads of the Settings page. The outside system of each is the host.

/**
 * Med's settings file while the page shows: the host's stream of it, and the
 * page's stored settings kept the same as the file, as classic Med keeps them
 * (`startSettingsFile`). Null until the host answers, and on a host with no
 * settings file.
 */
export function useSettingsFileSync() {
  // Its own fetch, not `browserFetch`: the host's live stream does not carry
  // the settings stream (`LIVE_PATH` in host/live-streams.ts), so it is a
  // stream of its own, as in classic Med.
  useEffect(() => startSettingsFile(undefined, { syncAppearance: false }), []);
  const file = useSettingsFile();
  // The file as an earlier visit read it can be old: a write built from it
  // would undo another change. Null until this visit's stream answers.
  const [before] = useState(file);
  return file === before ? null : file;
}

const reason = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

/**
 * The login item of a host that can have one (`med web`'s, and the login
 * service's): whether it is on, and a switch for it. Null on other hosts and
 * until the host answers.
 */
export function useLoginItem() {
  const [api] = useState(() => createSetupApi(browserFetch));
  const [login, setLogin] = useState<SetupStatus["login"] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    api
      .status()
      .then((status) => current && setLogin(status.login))
      // A foreground review host has no setup.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [api]);
  const set = (enabled: boolean) => {
    setError("");
    api
      .login(enabled)
      .then(setLogin)
      .catch((error: unknown) => setError(reason(error, String(error))));
  };
  return { login, error, set };
}

/** The code hosts in the sources' remotes, and the editors on this Mac. Null while the host reads them. */
export function useOpenInHosts() {
  const [found, setFound] = useState<OpenInHosts | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    createApi(browserFetch, readBrowserToken())
      .json("/api/open-in/hosts", openInHostsSchema, { signal: controller.signal })
      .then(setFound)
      .catch(() => {
        if (!controller.signal.aborted) setFound({ hosts: [], editors: [] });
      });
    return () => controller.abort();
  }, []);
  return found;
}

/**
 * The Grafanas that charts read panels from. `listed` is the setting's value
 * as text: a change, also an agent's edit of the file, reads them again.
 */
export function useGrafanaSites(listed: string) {
  const [sites, setSites] = useState<GrafanaSite[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    grafanaSites(abort.signal)
      .then((answer) => setSites(answer.sites))
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setFailure(reason(error, "Med could not reach Grafana."));
      });
    return () => abort.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `listed` is the trigger: a new list reads the sites again.
  }, [listed]);
  return { sites, setSites, failure, setFailure };
}
