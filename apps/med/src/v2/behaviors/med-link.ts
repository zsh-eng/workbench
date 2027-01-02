import { pageOfPath, reviewIdOfPath, stripV2Prefix } from "./main-mode";

function separateEntry(url: URL) {
  return (
    url.pathname === "/files" ||
    url.pathname.startsWith("/file/") ||
    url.pathname === "/design" ||
    url.pathname === "/elements"
  );
}

/** Local file paths and Markdown fragments belong to the document. Only
 * route addresses in this Med instance (including scheme and port). */
export function medLink(href: string, origin: string): URL | undefined {
  if (!/^(?:https?:\/\/|\/(?!\/))/i.test(href)) return;
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin || url.username || url.password) return;
    const path = stripV2Prefix(url.pathname);
    if (
      path === "/" ||
      separateEntry(url) ||
      (pageOfPath(path) &&
        (!path.slice(1).includes("/") || /^\/(?:settings|dashboards|new)\//.test(path))) ||
      reviewIdOfPath(path) ||
      /^\/vault\/[\w-]+\/?$/.test(path) ||
      (path === "/file" && url.searchParams.get("repo") && url.searchParams.get("path"))
    )
      return url;
  } catch {
    return;
  }
}

declare global {
  interface WindowEventMap {
    "med:open-link": CustomEvent<URL>;
  }
}

export function openMedLink(href: string) {
  const url = medLink(href, location.origin);
  if (!url) return false;
  // The standalone reader and design catalogue have separate entry points.
  // They share the same window but need a document navigation.
  if (
    separateEntry(url) ||
    window.dispatchEvent(new CustomEvent("med:open-link", { detail: url, cancelable: true }))
  ) {
    window.location.assign(url.href);
  }
  return true;
}
