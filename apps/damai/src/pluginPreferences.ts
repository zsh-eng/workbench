import { desktop } from "./desktop";
import { useSyncExternalStore } from "react";
import type { PluginId } from "./plugins";

// Local to this browser profile. Never include these in shared hub settings.
// A mounted window owns its feature lifetimes until it closes or reloads.
export type OptionalPlugin = Extract<
  PluginId,
  "formatter" | "properties" | "pdf" | "zip" | "journal" | "hosted" | "guides"
>;
// Only local features can be installed in the folder-only host. Keep
// desktop defaults separate so browser profiles retain their choices.
export const pluginAvailable = (id: OptionalPlugin) =>
  !desktop || (id !== "journal" && id !== "hosted");
const key = desktop ? "damai.desktop.disabled-plugins.v1" : "damai.disabled-plugins.v1";
const listeners = new Set<() => void>();
function read(): Set<string> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(data)) return new Set(data.filter((id) => typeof id === "string"));
  } catch {
    // Storage can be unavailable in a private window.
  }
  return new Set<string>(desktop ? ["zip", "pdf", "formatter"] : []);
}
let disabled: Set<string> | undefined;
function current() {
  return (disabled ??= read());
}
export function pluginEnabled(id: OptionalPlugin) {
  return pluginAvailable(id) && !current().has(id);
}
export function subscribePlugins(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function usePluginEnabled(id: OptionalPlugin) {
  return useSyncExternalStore(subscribePlugins, () => pluginEnabled(id));
}
export function useDisabledPlugins() {
  return useSyncExternalStore(subscribePlugins, current);
}
export function setPluginEnabled(id: OptionalPlugin, on: boolean) {
  if (!pluginAvailable(id)) return;
  // A different tab may have changed another plugin since we opened.
  // Persist only this choice without unmounting features in either tab.
  const updated = (previous: Set<string>) => {
    const next = new Set(previous);
    if (on) next.delete(id);
    else next.add(id);
    return next;
  };
  const next = updated(current());
  localStorage.setItem(key, JSON.stringify([...updated(read())]));
  disabled = next;
  for (const listener of listeners) listener();
}
