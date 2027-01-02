// Only trusted, bundled modules. Keep declarations at their call sites so
// a storage worker cannot pull UI modules into its own import graph.
export const triggers = {
  folder: "vault.folder",
  managed: "vault.managed",
  loro: "vault.managed",
  hosted: "sync.hosted",
  formatter: "command.format",
  properties: "markdown.frontmatter",
  pdf: "viewer.pdf",
  journal: "workspace.journal",
  guides: "workspace.guides",
  standalone: "workspace.journal.recovery",
  zip: "export.zip",
  offline: "web.install",
} as const;

export type PluginId = keyof typeof triggers;

// Select this loader at build time so desktop ships no browser storage or
// optional engines, even as lazy chunks.
export function unavailable(): Promise<never> {
  return Promise.reject(Error("Unavailable in folder-only mode"));
}

// A module may have several consumers (panes, the inspector, concurrent
// commands). Share the first load. Forget a rejection here, though the browser
// may cache a failed module request until reload.
// Loading doesn't own the lifetime of a view, worker or sync connection.
export function plugin<T>(id: PluginId, load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => {
    if (pending) return pending;
    const start = performance.now();
    pending = load().then(
      (module) => {
        try {
          performance.measure("damai.plugin." + id, { start, detail: triggers[id] });
        } catch {
          // Older WebViews may lack User Timing Level 3. The module is usable.
        }
        return module;
      },
      (error) => {
        pending = undefined;
        throw error;
      },
    );
    return pending;
  };
}
