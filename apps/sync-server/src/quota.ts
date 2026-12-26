import type { Context } from "hono";
import type { AppEnv } from "./env";

export interface TrafficLimits {
  WRITE_RATE?: RateLimit;
}

// Only database guards can signal these errors. Other failures must stay
// visible as errors, including failures to read the policy.
export function quotaError(c: Context<AppEnv>, error: Error) {
  const dimension = /\bsync_quota_(rows|d1_bytes|r2_bytes)\b/.exec(error.message)?.[1];
  if (dimension) return c.json({ error: "quota_exceeded", dimension }, 402);
}

export function objectPath(user: string, namespace: string, id: string) {
  return `users/${encodeURIComponent(user)}/apps/${namespace}/${id}`;
}

// Both the usage delta and the catalogue write check this in the same
// transaction. An upload overtaken by collection must retry from reserve.
export const UPLOAD_TARGET = `SELECT 1 FROM sync_file_targets
  WHERE user_id=? AND namespace=? AND id=? AND purging=0 AND (r2_key=? OR r2_key IS NULL)`;

// Use the same predicate for usage and publication in one D1 transaction.
// Concurrent seeds can reserve different objects, but only one can go live.
export function uploadTarget(history: boolean) {
  return history
    ? UPLOAD_TARGET +
        ` AND NOT EXISTS (
    SELECT 1 FROM file_storage f WHERE f.user_id=sync_file_targets.user_id
    AND f.namespace=sync_file_targets.namespace
    AND ((f.media_type=? AND f.deleted_at IS NULL)
      OR (f.id=sync_file_targets.id AND f.media_type<>?))
  )`
    : UPLOAD_TARGET;
}

// A file ID names immutable bytes. Pending claims survive ambiguous R2
// errors and lost D1 replies. A retry shares the same claim. After the
// catalogue commit, even a soft-deleted object is already counted.
export async function reserveFile(c: Context<AppEnv>, id: string, size: number) {
  const db = c.env.DATABASE;
  const key = [c.get("user").id, c.get("namespace"), id];
  const base = objectPath(key[0], key[1], id);
  const [, existing] = await db.batch<{ bytes: number; r2_key: string | null; purging: number }>([
    db
      .prepare(`INSERT INTO sync_uploads(user_id,namespace,id,bytes,created_at,r2_key)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS
        (SELECT 1 FROM file_storage WHERE user_id=? AND namespace=? AND id=?)
      AND NOT EXISTS
        (SELECT 1 FROM sync_uploads WHERE user_id=? AND namespace=? AND id=?)`)
      .bind(...key, size, Date.now(), base + "/" + crypto.randomUUID(), ...key, ...key),
    db
      .prepare(
        "SELECT bytes,r2_key,purging FROM sync_file_targets WHERE user_id=? AND namespace=? AND id=?",
      )
      .bind(...key),
  ]);
  const target = existing.results[0];
  if (existing.results.length !== 1 || target.bytes !== size) return { error: "size" } as const;
  if (target.purging) return { error: "retry" } as const;
  return { key: target.r2_key ?? base };
}
