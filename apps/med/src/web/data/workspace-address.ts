// Keep an explicit Classic workspace in Classic across tab changes and reloads.
// Leave shared review links and default V2 launches unchanged.
export function workspaceAddress(
  path: string,
  current: Pick<Location, "search" | "origin"> = location,
) {
  if (new URLSearchParams(current.search).get("view") !== "classic") return path;
  const url = new URL(path, current.origin);
  url.searchParams.set("view", "classic");
  return url.pathname + url.search + url.hash;
}
