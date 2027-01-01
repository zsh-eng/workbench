export const escapeWiki = (path: string) =>
  path.replace(/[%#|[\]]|^\s+|\s+$/gu, (match) => encodeURIComponent(match));

export function directory(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}
