export function readBrowserToken(): string {
  if (typeof location === "undefined") return "";
  return new URLSearchParams(location.hash.slice(1)).get("token") ?? "";
}

/** Exchange the launch token for a same-origin cookie usable by new review tabs. */
export async function authorizeBrowser(fetcher: typeof fetch = fetch): Promise<void> {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (!token) return;
  const response = await fetcher("/api/auth", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  // A stale launch mustn't override a valid cookie, including one obtained
  // later in a second tab. Preserve the token on transient server failures.
  if (!response.ok && response.status !== 401) return;
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (fragment.get("token") !== token) return;
  fragment.delete("token");
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${location.search}${fragment.size ? `#${fragment}` : ""}`,
  );
}
