// Window-local reading state wins. Keep it independent of the last
// shared snapshot so a damaged or full store cannot take both down.
type Store = "sessionStorage" | "localStorage";

export function readView(store: Store, key: string): unknown {
  try {
    return JSON.parse(window[store].getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export function positions<T>(
  key: string,
  limit: number,
  valid: (position: T) => boolean,
): [string, T][] {
  for (const store of ["sessionStorage", "localStorage"] as const) {
    const value = readView(store, key);
    if (
      Array.isArray(value) &&
      value.every(
        (pair) =>
          Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && valid(pair[1]),
      )
    )
      return value.slice(-limit);
  }
  return [];
}

export function saveView(key: string, shared: string, own = shared) {
  let local = false;
  try {
    localStorage.setItem(key, shared);
    local = true;
  } catch {
    // Session storage can still retain this window on reload.
  }
  try {
    sessionStorage.setItem(key, own);
    return { local, session: true };
  } catch {
    // Avoid preferring an old session over a newer, saved snapshot.
    if (local)
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* disabled */
      }
    return { local, session: false };
  }
}
