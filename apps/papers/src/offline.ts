import { createAppUpdate } from "@workbench/background-activity/service-worker";
import { useEffect, useState } from "react";

// A successful write alone isn't a capability check. A separate, temporary
// cache keeps concurrent tests in other tabs independent.
async function workerPath() {
  const fallback = "/sw.js?indexed";
  if (navigator.serviceWorker.controller?.scriptURL === new URL(fallback, location.href).href)
    return fallback;
  const name = "papers-probe-" + crypto.randomUUID();
  const key = "/__papers_probe__";
  try {
    const cache = await caches.open(name);
    await cache.put(key, new Response("ok"));
    return (await (await cache.match(key))?.text()) === "ok" ? "/sw.js" : fallback;
  } catch {
    return fallback;
  } finally {
    await globalThis.caches?.delete(name).catch(() => {});
  }
}

// Another tab can activate an update while a check is in flight.
function checkFiles(worker: ServiceWorker) {
  return new Promise<boolean>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (ok: boolean) => {
      port1.close();
      window.clearTimeout(timeout);
      resolve(ok);
    };
    const timeout = window.setTimeout(() => finish(false), 5000);
    port1.onmessage = (e) => finish(e.data === true);
    try {
      worker.postMessage({ type: "PAPERS_CHECK" }, [port2]);
    } catch {
      finish(false);
    }
  });
}

export function useOffline(flash: (text: string) => void, editing: () => boolean) {
  const [offline, ready] = useState<boolean | null>(
    import.meta.env.PROD && navigator.serviceWorker ? null : false,
  );
  const [update, upgrade] = useState<() => void>();
  useEffect(() => {
    const container = navigator.serviceWorker;
    if (!import.meta.env.PROD || !container) return;
    let disposed = false;
    async function verify() {
      const worker = container.controller;
      if (!worker) return;
      const valid = await checkFiles(worker);
      if (disposed || worker !== container.controller) return;
      ready(valid);
      return valid;
    }
    const onChange = () => void verify();
    container.addEventListener("controllerchange", onChange);
    const app = createAppUpdate({
      container,
      register: async () => {
        const valid = await verify();
        if (disposed) return;
        // A second tab may share the repaired cache before the first tab
        // has accepted the update. Don't supersede its pending installer.
        const existing = await container.getRegistration();
        if (existing?.installing || existing?.waiting) return existing;
        const current = container.controller?.scriptURL;
        // A missing file does not change the worker's source. Switch the
        // script URL to request a fresh installation without unregistering
        // the worker still serving the rest of the app.
        const path = valid && current ? current : await workerPath();
        const url = new URL(path, location.href);
        if (valid === false && url.href === current) url.searchParams.set("repair", "1");
        const registration = await container.register(url);
        const first = !container.controller && registration.installing;
        if (first)
          first.addEventListener("statechange", () => {
            if (first.state === "redundant" && !container.controller) ready(false);
          });
        return registration;
      },
      policy: () => "wait",
      reloadGuard: () => () => !editing(),
      reload: () => location.reload(),
    });
    const unsubscribe = app.subscribe(() => {
      const { status, error } = app.getSnapshot();
      if (status === "ready") {
        // A takeover in another tab makes apply() reload immediately.
        // Guard both the initial click and a delayed controller change.
        upgrade(() => () => {
          if (!editing()) app.apply();
        });
        flash("Update available in Library settings");
      } else if (error && !container.controller) {
        ready(false);
        flash("Reconnect and reload to enable offline use.");
      }
    });
    return () => {
      unsubscribe();
      app.dispose();
      disposed = true;
      container.removeEventListener("controllerchange", onChange);
    };
  }, [flash, editing]);
  return { offline, update };
}
