import { LinkGraph } from "./graph";
import { compare, hit, prepare, queryPlan, rank, type IndexedEntry, type Match } from "./query";
import { Signatures } from "./signatures";
import type { NoteLink, SearchEntry, SearchHit, SearchOptions } from "./types";

export type * from "./types";
export { parseNote } from "./links";

export class VaultIndex {
  private rows = new Map<string, IndexedEntry>();
  private graph = new LinkGraph();
  private signatures = new Signatures<IndexedEntry>();

  get size() {
    return this.rows.size;
  }

  replace(entries: readonly SearchEntry[]) {
    this.rows.clear();
    this.graph = new LinkGraph();
    this.signatures = new Signatures();
    this.update(entries);
  }

  update(entries: readonly SearchEntry[], removedIds: readonly string[] = []) {
    for (const id of removedIds) this.remove(id);
    for (const entry of entries) {
      const prior = this.rows.get(entry.id);
      if (prior && prior.path === entry.path && prior.text === entry.text) {
        prior.updatedAt = entry.updatedAt;
        continue;
      }
      const row = prepare(entry);
      if (prior) this.remove(row.id);
      row.slot = this.signatures.add(row, [
        row.body,
        row.fullPath,
        row.title,
        ...row.tags,
        ...row.aliases,
      ]);
      this.rows.set(row.id, row);
      this.graph.bind(row, true);
    }
  }

  remove(id: string) {
    const row = this.rows.get(id);
    if (!row) return;
    this.graph.bind(row, false);
    this.signatures.remove(row.slot);
    this.rows.delete(id);
  }

  metadata(id: string) {
    return this.rows.get(id)?.metadata;
  }
  resolve(sourceId: string, destination: string, syntax: NoteLink["syntax"] = "wiki") {
    return this.graph.resolve(this.rows.get(sourceId), destination, syntax);
  }
  outgoing(id: string) {
    return this.graph.outgoing(this.rows.get(id));
  }
  backlinks(id: string) {
    return this.graph.backlinks(this.rows.get(id));
  }

  // Retain just the best K matches. The worker can stop iterating at any
  // yield, including while constructing expensive Unicode excerpts.
  *steps(query: string, options: SearchOptions = {}): Generator<void, SearchHit[]> {
    const plan = queryPlan(query, options);
    if (!plan.limit || (!plan.terms.length && !plan.open)) return [];
    const best: Match[] = [];
    let count = 0;
    for (const row of this.signatures.candidates(plan.literals)) {
      if (++count % 128 === 0) yield;
      const candidate = rank(row, plan);
      if (!candidate || (best.length === plan.limit && compare(candidate, best.at(-1)!) >= 0))
        continue;
      let low = 0,
        high = best.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (compare(candidate, best[mid]!) < 0) high = mid;
        else low = mid + 1;
      }
      best.splice(low, 0, candidate);
      if (best.length > plan.limit) best.pop();
    }
    const results: SearchHit[] = [];
    for (const match of best) {
      if (results.length % 8 === 0) yield;
      results.push(hit(match, plan));
    }
    return results;
  }

  search(query: string, options: SearchOptions = {}) {
    const search = this.steps(query, options);
    for (;;) {
      const result = search.next();
      if (result.done) return result.value;
    }
  }
}
