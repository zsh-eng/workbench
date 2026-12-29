import { SearchClient } from "./client";
import type { SearchOptions, SearchResults } from "./types";

/** One in-memory index and one search stream per local library. */
export class LibrarySearch extends SearchClient {
  constructor(
    worker = new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" }),
  ) {
    super([], worker);
  }
  override async search(query: string, options?: SearchOptions): Promise<SearchResults> {
    const results = await super.search(query, options);
    if (results.total || options?.mode || !query.trim() || /["“”]/.test(query)) return results;
    const partial = await super.search(query, { ...options, mode: "substring" });
    return { ...partial, partial: partial.total > 0 };
  }
}
