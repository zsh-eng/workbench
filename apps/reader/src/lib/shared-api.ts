import { reader } from "@zsh-eng/local-sync/workbench";
import { openBrowserSyncProfile } from "@zsh-eng/local-sync";
import { getLabRuntime } from "@/features/sync-lab/runtime";
/** Production uses shared sync; an explicit empty override retains the legacy profile. */
const sharedApi =
  import.meta.env.VITE_SHARED_API_URL ?? (import.meta.env.PROD ? "https://api.zsheng.app" : "");
export const SHARED_API_ORIGIN = sharedApi ? new URL(sharedApi).origin : "";
const originSuffix = SHARED_API_ORIGIN ? `:shared:${SHARED_API_ORIGIN}` : "";
export const syncProfile =
  SHARED_API_ORIGIN && typeof window !== "undefined" && !getLabRuntime()
    ? openBrowserSyncProfile({
        origin: SHARED_API_ORIGIN,
        namespace: reader.namespace,
        legacyStateKey: "epub-reader-sync-v2-state" + originSuffix,
        legacyStatusKey: "epub-reader-sync-status" + originSuffix,
      })
    : undefined;
export const SHARED_STORAGE_SUFFIX = syncProfile?.suffix ?? originSuffix;
