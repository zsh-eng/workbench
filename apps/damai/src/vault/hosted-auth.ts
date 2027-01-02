import type { Hub } from "./types";

// The sign-in page runs on the Workbench API origin. Damai never sees
// passwords, OAuth codes or the HttpOnly session cookie.
export function workbenchOrigin(input: string): string {
  const url = new URL(input);
  if (
    url.href !== url.origin + "/" ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    throw Error("Use the exact HTTPS or loopback origin of the Workbench API.");
  return url.origin;
}

export function signInUrl(origin: string): string {
  const url = new URL("/login", workbenchOrigin(origin));
  url.searchParams.set("returnTo", location.origin);
  return url.href;
}

export async function account(
  origin: string,
  signal?: AbortSignal,
): Promise<{ userId: string; email: string } | null> {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(workbenchOrigin(origin) + "/api/me", {
    credentials: "include",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  if (response.status === 401) return null;
  if (!response.ok) throw Error("Cannot check your Workbench account.");
  const { userId, user } = await response.json();
  if (
    typeof userId !== "string" ||
    !userId ||
    user?.id !== userId ||
    typeof user.email !== "string"
  )
    throw Error("Invalid Workbench account response.");
  return { userId, email: user.email };
}

// Wake-up hints only. HTTP pull is authoritative. Renew before the server
// stops sending at five minutes so a revoked session cannot watch forever.
export function watch(origin: string, hub: Hub, onChange: (high: number) => void) {
  if (!hub.hosted || typeof WebSocket === "undefined") return () => {};
  const url = new URL(
    "/api/damai/" + encodeURIComponent(hub.hosted.slug) + "/events",
    workbenchOrigin(origin),
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("epoch", hub.id);
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let delay = 1_000;

  function retry() {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(connect, delay);
    delay = Math.min(60_000, delay * 2);
  }

  function connect() {
    if (stopped) return;
    try {
      const current = new WebSocket(url);
      socket = current;
      current.onmessage = (event) => {
        if (
          stopped ||
          socket !== current ||
          typeof event.data !== "string" ||
          event.data.length > 64
        )
          return;
        let head: unknown;
        try {
          head = JSON.parse(event.data)?.head;
        } catch {
          return;
        }
        if (typeof head !== "number" || !Number.isSafeInteger(head) || head < 0) return;
        delay = 1_000;
        onChange(head);
      };
      current.onclose = () => {
        if (socket === current) retry();
      };
      // Do not wait indefinitely for a half-open TCP connection to close.
      timer = setTimeout(() => {
        socket = undefined;
        current.close();
        connect();
      }, 270_000);
    } catch {
      retry();
    }
  }

  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.close();
  };
}
