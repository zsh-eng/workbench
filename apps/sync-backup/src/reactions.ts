import { wb } from "./bindings";
/**
 * Generic derived-action runner over the local SQLite sync mirror.
 *
 * Each `Reaction` watches one or more namespaces and tracks its own cursor in
 * `reaction_cursors`. Reactions run outside `writerLock` so slow network or
 * browser work never blocks `wb sync` or `wb hourly`, and use `withWriteLock`
 * only for brief SQLite reads/writes.
 */
import { join } from "node:path";
import { arctic, type LinkResult } from "./arctic";
import { buildSpaced } from "./spaced";
import { NAMESPACES, Store, type StoredRecord } from "./store";

export type SyncChangeEvent = StoredRecord;

export interface ReactionContext {
  origin: string;
  token: string;
  directory: string;
  signal?: AbortSignal;
  /** Runs `fn` against an opened `Store` while holding `writerLock`. */
  withWriteLock: <T>(
    fn: (store: Store) => Promise<T> | T,
    options?: { ignoreAbort?: boolean },
  ) => Promise<T>;
  /** Pulls latest delta for a namespace so follow-up checks see fresh state. */
  syncNamespace: (namespace: string) => Promise<void>;
  /** Emits structured progress/event records (stderr in human mode, stdout JSONL in --json). */
  log: (event: Record<string, unknown>) => void;
}

export interface Reaction {
  /** Stable identifier persisted in `reaction_cursors` and `reaction_backoff`. */
  name: string;
  /** Sync namespaces that wake this reaction. */
  namespaces: readonly string[];
  /** Extra namespaces to keep synced alongside `namespaces` (read as context). */
  auxNamespaces?: readonly string[];
  /**
   * When true (default), a reaction with no saved cursor initializes to the
   * current mirror head so it reacts only to new changes unless `--backfill`
   * is passed.
   */
  startAtHead?: boolean;
  /**
   * When true, collapses the entire unread range up to `maxSeq(namespace)` into
   * one `handle()` call (for full-projection builders like `spaced-build`).
   */
  coalesce?: boolean;
  /** Handles an ordered batch of newly synced records in `namespace`. */
  handle(
    namespace: string,
    changes: SyncChangeEvent[],
    ctx: ReactionContext,
  ): Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const retryAfterMs = (tries: number) => Math.min(2 ** (tries - 1), 30) * DAY_MS;

type ReaderOverride = Parameters<typeof arctic>[0]["read"];

/**
 * Fetches and uploads missing text for newly saved Arctic links, using the
 * same extractor + Unwall pipeline as `wb arctic text`.
 */
export function arcticTextReaction(
  options: {
    unwall?: boolean;
    readTimeoutMs?: number;
    read?: ReaderOverride;
  } = {},
): Reaction {
  return {
    name: "arctic-text",
    namespaces: [wb.links.namespace],
    auxNamespaces: [wb.content.namespace],
    startAtHead: true,
    async handle(_namespace, changes, ctx) {
      const candidateIds = new Set<string>();
      for (const change of changes) {
        if (change.isDeleted || !change.recordId) continue;
        if (change.tableName === "library" || change.tableName === "article") {
          candidateIds.add(change.recordId);
        }
      }
      if (!candidateIds.size) return;

      // Ensure arctic-content is current before checking which links lack text.
      await ctx.syncNamespace(wb.content.namespace);

      const now = Date.now();
      const targets = await ctx.withWriteLock((store) => {
        const list: { id: string; url: string }[] = [];
        for (const id of candidateIds) {
          const articleRaw = store.liveRecord(wb.links, `article/${id}`);
          const libraryRaw = store.liveRecord(wb.links, `library/${id}`);
          if (!articleRaw || !libraryRaw) continue;
          if (store.liveRecord(wb.content, `content/${id}`)) continue;
          try {
            const library = JSON.parse(libraryRaw) as Record<string, unknown>;
            const article = JSON.parse(articleRaw) as Record<string, unknown>;
            if (library.saved !== true || typeof article.url !== "string")
              continue;
            const backoff = store.getBackoff("arctic-text", id);
            if (backoff && backoff.retryAt > now) continue;
            list.push({ id, url: article.url });
          } catch {
            /* Ignore malformed records. */
          }
        }
        return list;
      });
      if (!targets.length) return;

      const byUrl = new Map(targets.map((item) => [item.url, item.id]));
      let uploadedAny = false;
      const results = await arctic({
        command: "text",
        origin: ctx.origin,
        token: ctx.token,
        inputs: targets.map((item) => item.url),
        text: true,
        unwall: options.unwall,
        readTimeoutMs: options.readTimeoutMs,
        signal: ctx.signal,
        read: options.read,
        onResult(result: LinkResult) {
          ctx.log({
            event: "reaction",
            reaction: "arctic-text",
            url: result.url ?? result.input,
            status: result.status,
            text: result.text,
            ...(result.words === undefined ? {} : { words: result.words }),
            ...(result.reason ? { reason: result.reason } : {}),
            ...(result.error ? { error: result.error } : {}),
          });
        },
      });

      const aborted = results.some((item) => item.status === "not tried");
      const attempted = results.filter((item) => item.status !== "not tried");
      if (attempted.length) {
        await ctx.withWriteLock(
          (store) => {
            for (const result of attempted) {
              const id = result.id ?? byUrl.get(result.input);
              if (!id) continue;
              if (result.text === "uploaded" || result.text === "kept") {
                store.clearBackoff("arctic-text", id);
                if (result.text === "uploaded") uploadedAny = true;
              } else {
                const prior = store.getBackoff("arctic-text", id);
                const nextTries = (prior?.tries ?? 0) + 1;
                store.recordBackoff(
                  "arctic-text",
                  id,
                  Date.now() + retryAfterMs(nextTries),
                  result.reason ?? result.error,
                );
              }
            }
          },
          { ignoreAbort: true },
        );
      }

      if (uploadedAny && !ctx.signal?.aborted) {
        await ctx.syncNamespace(wb.content.namespace).catch(() => undefined);
      }
      if (aborted) {
        throw ctx.signal?.reason ?? Error("arctic-text aborted");
      }
    },
  };
}

/** Rebuilds `spaced.sqlite` whenever new Spaced records arrive. */
export function spacedBuildReaction(): Reaction {
  return {
    name: "spaced-build",
    namespaces: [wb.spaced.namespace],
    startAtHead: true,
    coalesce: true,
    async handle(_namespace, changes, ctx) {
      if (!changes.length) return;
      const built = await ctx.withWriteLock((store) =>
        buildSpaced(store.db, join(ctx.directory, "spaced.sqlite")),
      );
      ctx.log({
        event: "reaction",
        reaction: "spaced-build",
        cards: built.cards,
        active: built.active,
        decks: built.decks,
        reviews: built.reviews,
      });
    },
  };
}

/**
 * Generic shell command reaction (`--on-change CMD`): feeds `{ namespace, changes }`
 * JSON on stdin and sets `WB_NAMESPACE`, `WB_DATA_DIR`, `WB_MIRROR_DB`, `WB_ORIGIN`.
 */
export function commandReaction(options: {
  name?: string;
  command: string;
  namespaces?: readonly string[];
}): Reaction {
  const name = options.name ?? "command";
  const namespaces = options.namespaces?.length
    ? [...options.namespaces]
    : [...NAMESPACES];
  return {
    name,
    namespaces,
    startAtHead: true,
    async handle(namespace, changes, ctx) {
      if (!changes.length) return;
      const payload = JSON.stringify({ namespace, changes }) + "\n";
      const proc = Bun.spawn(["/bin/sh", "-c", options.command], {
        stdin: new Blob([payload]),
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          WB_NAMESPACE: namespace,
          WB_DATA_DIR: ctx.directory,
          WB_MIRROR_DB: join(ctx.directory, "mirror.sqlite"),
          WB_ORIGIN: ctx.origin,
        },
      });
      const onAbort = () => {
        try {
          proc.kill("SIGTERM");
        } catch {
          /* Process already exited. */
        }
      };
      ctx.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const [code, stdout, stderr] = await Promise.all([
          proc.exited,
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
        ]);
        if (code !== 0) {
          throw Error(
            `command reaction exited with ${code}${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
          );
        }
        ctx.log({
          event: "reaction",
          reaction: name,
          namespace,
          changes: changes.length,
          ...(stdout.trim() ? { output: stdout.trim().slice(0, 500) } : {}),
        });
      } finally {
        ctx.signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}

/**
 * Initializes missing cursors for all reactions (either at current mirror head
 * or at `0` when `backfill` is true).
 */
export async function initReactionCursors(
  reactions: readonly Reaction[],
  ctx: ReactionContext,
  backfill = false,
): Promise<void> {
  await ctx.withWriteLock((store) => {
    for (const reaction of reactions) {
      for (const ns of reaction.namespaces) {
        if (store.getReactionCursor(reaction.name, ns) !== null) continue;
        const start =
          !backfill && (reaction.startAtHead ?? true) ? store.maxSeq(ns) : 0;
        store.setReactionCursor(reaction.name, ns, start);
      }
    }
  });
}

/**
 * Advances every reaction watching `namespaces` across all records in
 * `mirror.sqlite` newer than each reaction's saved cursor.
 */
export async function runReactions(
  reactions: readonly Reaction[],
  namespaces: readonly string[],
  ctx: ReactionContext,
  batchSize = 200,
): Promise<number> {
  const targetSet = new Set(namespaces);
  let processedBatches = 0;

  for (const reaction of reactions) {
    if (ctx.signal?.aborted) break;
    for (const ns of reaction.namespaces) {
      if (!targetSet.has(ns) || ctx.signal?.aborted) continue;
      while (!ctx.signal?.aborted) {
        try {
          const { cursor, batch, nextCursor } = await ctx.withWriteLock(
            (store) => {
              const saved = store.getReactionCursor(reaction.name, ns) ?? 0;
              if (reaction.coalesce) {
                const head = store.maxSeq(ns);
                if (head <= saved) {
                  return {
                    cursor: saved,
                    batch: [] as StoredRecord[],
                    nextCursor: saved,
                  };
                }
                return {
                  cursor: saved,
                  batch: store.recordsSince(ns, saved, 1),
                  nextCursor: head,
                };
              }
              const rows = store.recordsSince(ns, saved, batchSize);
              return {
                cursor: saved,
                batch: rows,
                nextCursor: rows.length
                  ? rows[rows.length - 1]!.serverSeq
                  : saved,
              };
            },
          );
          if (!batch.length || nextCursor <= cursor) break;
          await reaction.handle(ns, batch, ctx);
          await ctx.withWriteLock(
            (store) => {
              store.setReactionCursor(reaction.name, ns, nextCursor);
            },
            { ignoreAbort: true },
          );
          processedBatches++;
        } catch (error) {
          if (ctx.signal?.aborted) break;
          ctx.log({
            event: "reaction_error",
            reaction: reaction.name,
            namespace: ns,
            error: error instanceof Error ? error.message : String(error),
          });
          // Leave cursor unchanged so the batch retries on the next cycle.
          break;
        }
      }
    }
  }

  return processedBatches;
}
