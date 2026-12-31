/** The 12 original bytes fit exactly in 16 URL-safe characters. Every link
 * identifies the entire saved review, without a lookup table or title text.
 * Thread and session addresses keep their existing form. */
export function reviewPath(id: string): string {
  if (!/^r_[\da-f]{24}$/.test(id)) return "/review/" + encodeURIComponent(id);
  let bytes = "";
  for (let i = 2; i < id.length; i += 2)
    bytes += String.fromCharCode(Number.parseInt(id.slice(i, i + 2), 16));
  return "/r/" + btoa(bytes).replaceAll("+", "-").replaceAll("/", "_");
}

export function reviewAddress(path: string): string | undefined {
  const compact = /^\/r\/([\w-]{16})\/?$/.exec(path)?.[1];
  if (!compact) return /^\/review\/([\w-]+)\/?$/.exec(path)?.[1];
  const bytes = atob(compact.replaceAll("-", "+").replaceAll("_", "/"));
  let id = "r_";
  for (const c of bytes) id += c.charCodeAt(0).toString(16).padStart(2, "0");
  return id;
}
