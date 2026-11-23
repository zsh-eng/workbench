import { getLabRuntime } from "@/features/sync-lab/runtime";
import type { SessionsResponse } from "@/types/session";
import { getOrCreateDeviceId } from "./device";
import { readerApiFetch } from "./shared-fetch";

type JsonResponse<T> = Omit<Response, "json"> & {
  json(): Promise<T>;
};

async function apiRequest(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  if (getLabRuntime()) {
    throw new Error("Production API requests are disabled in Sync Lab.");
  }
  const headers = new Headers(init.headers);
  if (!headers.has("X-Device-ID")) {
    headers.set("X-Device-ID", getOrCreateDeviceId());
  }
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  return readerApiFetch(`${base}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
}

export const honoClient = {
  api: {
    sessions: {
      $get: () =>
        apiRequest("/api/sessions") as Promise<JsonResponse<SessionsResponse>>,
    },
    devices: {
      $get: () => apiRequest("/api/devices"),
    },
    sync: {
      v2: {
        pull: {
          $get: (
            options: { query: Record<string, string> },
            init?: { headers?: HeadersInit },
          ) => {
            const params = new URLSearchParams(options.query);
            return apiRequest(`/api/sync/v2/pull?${params.toString()}`, {
              headers: init?.headers,
            });
          },
        },
        push: {
          $post: (
            options: { json: unknown },
            init?: { headers?: HeadersInit },
          ) => {
            const headers = new Headers(init?.headers);
            headers.set("Content-Type", "application/json");
            return apiRequest("/api/sync/v2/push", {
              method: "POST",
              headers,
              body: JSON.stringify(options.json),
            });
          },
        },
      },
    },
  },
};
