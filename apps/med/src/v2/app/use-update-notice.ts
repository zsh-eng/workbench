import { useCallback, useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/shared/protocol";
import { readBrowserToken } from "@/web/data/auth";

interface BuildStatus {
  /** The server runs older code than the build on disk. */
  stale: boolean;
  /** Entry script of the page build on disk. */
  entry: string | null;
  /** The server can replace itself. */
  restart: boolean;
  /** Changes when a new server process answers. */
  instance?: string;
}

export type UpdateNoticeKind =
  | { kind: "restart"; canRestart: boolean }
  | { kind: "reload" }
  | { kind: "restarting" }
  | { kind: "failed"; message: string; retry: boolean };

export interface UpdateNoticeState {
  readonly notice: UpdateNoticeKind | null;
  readonly restart: () => void;
  readonly reload: () => void;
  readonly dismiss: () => void;
}

/** A production page names its hashed entry script; the Vite dev page does not. */
function pageEntry(): string | null {
  return (
    document
      .querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')
      ?.getAttribute("src") ?? null
  );
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = readBrowserToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

async function readBuild(timeoutMs = 2000): Promise<BuildStatus | null> {
  try {
    const response = await fetch("/api/build", {
      cache: "no-store",
      headers: authHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok ? ((await response.json()) as BuildStatus) : null;
  } catch {
    return null;
  }
}

/** A server started from a terminal cannot replace itself; retrying cannot help. */
class RestartUnavailable extends Error {
  constructor() {
    super("This Med server cannot restart itself. Restart it from its terminal.");
  }
}

/**
 * Asks the managed server to replace itself, then reloads once the new
 * instance answers.
 */
async function restartServer(): Promise<void> {
  const before = await readBuild();
  if (before && !before.restart) throw new RestartUnavailable();
  const response = await fetch("/api/service/restart", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: "{}",
    signal: AbortSignal.timeout(15_000),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(apiErrorMessage(data) ?? "Med could not restart.");
  }
  const previousInstance =
    (typeof data === "object" &&
    data !== null &&
    "instance" in data &&
    typeof data.instance === "string"
      ? data.instance
      : undefined) ?? before?.instance;
  const deadline = Date.now() + 30_000;
  let sawDown = false;
  while (Date.now() < deadline) {
    await new Promise<void>((done) => {
      window.setTimeout(done, 80);
    });
    const build = await readBuild(1500);
    if (!build) {
      sawDown = true;
      continue;
    }
    const changed = previousInstance ? build.instance !== previousInstance : sawDown;
    if (changed) {
      window.location.reload();
      return;
    }
  }
  throw new Error("Med did not come back. Run med web in a terminal.");
}

/**
 * Polls `/api/build` for a newer host or page build and drives managed
 * self-restarts with automatic reload once the new instance answers.
 * Outside systems: `/api/build`, `/api/service/restart`, window focus/visibility, timer.
 */
export function useUpdateNotice(interval = 60_000): UpdateNoticeState {
  const [entry] = useState(pageEntry);
  const [notice, setNotice] = useState<UpdateNoticeKind | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const restarting = useRef(false);

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    const check = async () => {
      if (restarting.current || document.visibilityState !== "visible") return;
      const build = await readBuild();
      if (cancelled || !build || restarting.current) return;
      const next: UpdateNoticeKind | null = build.stale
        ? { kind: "restart", canRestart: build.restart }
        : build.entry && build.entry !== entry
          ? { kind: "reload" }
          : null;
      setKey(`${build.stale}:${build.entry}`);
      setNotice((current) =>
        next?.kind === "restart" && current?.kind === "failed" ? current : next,
      );
    };
    void check();
    const timer = window.setInterval(() => {
      void check();
    }, interval);
    const onCheck = () => {
      void check();
    };
    window.addEventListener("focus", onCheck);
    document.addEventListener("visibilitychange", onCheck);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onCheck);
      document.removeEventListener("visibilitychange", onCheck);
    };
  }, [entry, interval]);

  const restart = useCallback(() => {
    if (restarting.current) return;
    restarting.current = true;
    setDismissed(null);
    setNotice({ kind: "restarting" });
    void restartServer().catch((error: unknown) => {
      restarting.current = false;
      setNotice({
        kind: "failed",
        message: error instanceof Error ? error.message : "Med could not restart.",
        retry: !(error instanceof RestartUnavailable),
      });
    });
  }, []);

  const reload = useCallback(() => {
    window.location.reload();
  }, []);

  const dismiss = useCallback(() => {
    setDismissed(key);
  }, [key]);

  const visible = notice && (dismissed !== key || notice.kind === "restarting") ? notice : null;
  return { notice: visible, restart, reload, dismiss };
}
