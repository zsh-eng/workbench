import { useLocation, useSearchParams, type NavigateOptions } from "react-router-dom";

// A view or filter replaces the current entry. Opening a detail can opt in
// to a new entry so Back restores the previous view with its filters.
export function useViewParams() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  function update(values: Record<string, string | null | undefined>, options?: NavigateOptions) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(values)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    if (next.toString() !== params.toString())
      setParams(next, { state, replace: true, ...options });
  }
  return { params, update };
}
