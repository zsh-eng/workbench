// Keep an origin across setup visits in this window. Never retain pasted
// credentials, paths, query parameters or fragments alongside the draft.
export function draftHubAddress(value: string): string {
  const address = value.trim().replace(/\/$/, "");
  if (!URL.canParse(address)) return "";
  const url = new URL(address);
  if (url.origin !== address) return "";
  if (
    url.protocol === "https:" ||
    (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  )
    return address;
  return "";
}
