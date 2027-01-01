import { spaced } from "@zsh-eng/local-sync/workbench";
import { createNamespacedHttpClient, SyncHttpError } from "@zsh-eng/local-sync";
import { SHARED_API_ORIGIN, syncProfile } from "../api";
import { guardScope, persistenceReady, stateStore } from "../db/persistence";

let client: ReturnType<typeof createNamespacedHttpClient> | undefined;

/**
 * A request to Spaced's shared files, answered with any status. One client
 * keeps the account's scope, so a read does not ask for it first; the server
 * still refuses a changed account (409). Writes refresh the scope first.
 * Guest requests stay local.
 */
export async function requestSharedFile(path: string, init?: RequestInit) {
  if (syncProfile?.userId === null) return new Response(null, { status: 401 });
  await persistenceReady;
  client ??= createNamespacedHttpClient({
    origin: SHARED_API_ORIGIN,
    expectedUserId: syncProfile?.requireUserId(),
    signal: syncProfile?.signal,
    guardScope,
    namespace: spaced.namespace,
    stateStore,
  });
  const read = ["GET", "HEAD"].includes(init?.method ?? "GET") || path === "/files/batch";
  return client.request(path, init, !read || !stateStore.read()?.scope).catch((error: unknown) => {
    if (error instanceof SyncHttpError && error.response) return error.response;
    throw error;
  });
}

/** Many files in one streamed answer (packages/file-batch). */
export const requestSharedFileBatch = (ids: string[], signal: AbortSignal) =>
  requestSharedFile("/files/batch", {
    method: "POST",
    body: JSON.stringify({ ids }),
    headers: { "Content-Type": "application/json" },
    signal,
  });
