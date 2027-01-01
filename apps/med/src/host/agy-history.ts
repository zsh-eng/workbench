import { stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { desktopAgyPrefix } from "../shared/found-sessions";
import { database } from "./vault/database";
import { z } from "zod";
import { probeRpc } from "./codex-runner";
import { agentEnvironment, type RunnableAgent } from "./owned-sessions";
import type { SessionInfo } from "./session-search";
import { userHome } from "./service/discover";

const desktopId = z.uuid();
const summary = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  cwd: z.string().refine(isAbsolute),
  title: z.string().nullish(),
  updatedAt: z.string().nullish(),
});

/** Never infer a project from the current thread. ACP owns the conversation
 * ID and its directory. A signed-out CLI or an older peer can decline. */
export async function listAntigravity(agent: RunnableAgent, home = userHome()) {
  const rows: SessionInfo[] = [];
  await probeRpc(agent, "acp", home, agentEnvironment({ HOME: home }), 3000, async (rpc) => {
    const init = await rpc.request<{
      agentCapabilities?: { sessionCapabilities?: { list?: unknown } };
    }>("initialize", { protocolVersion: 1, clientCapabilities: {} });
    if (!init.agentCapabilities?.sessionCapabilities?.list) return;
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await rpc.request<{ sessions: unknown[]; nextCursor?: string }>("session/list", {
        cursor,
      });
      for (const item of page.sessions) {
        const parsed = summary.safeParse(item);
        if (!parsed.success) continue;
        const { sessionId: id, cwd, title, updatedAt } = parsed.data;
        const at = Date.parse(updatedAt ?? "") || 0;
        rows.push({
          agent: "agy",
          id,
          cwd,
          title: title?.trim().slice(0, 200) || "Antigravity conversation",
          mtimeMs: at,
          createdAt: at,
        });
        if (rows.length >= 10000) return;
      }
      cursor = page.nextCursor;
      if (typeof cursor !== "string" || !cursor || seen.has(cursor)) return;
      seen.add(cursor);
    } while (seen.size < 100);
  });
  return rows;
}

/** The desktop app's own index. Never scan conversation bodies to search,
 * infer a checkout, or launch a second agent to read a Desktop transcript. */
export async function desktopAntigravity(home = userHome()): Promise<SessionInfo[]> {
  const path = join(home, ".gemini", "antigravity", "conversation_summaries.db");
  // A closed WAL database without sidecars fails read-only in Bun. Open
  // the settled file without creating sidecars. For live indexes read the WAL.
  const wal = await stat(path + "-wal").catch(() => undefined);
  const db = await (
    wal
      ? database(path, true)
      : database(pathToFileURL(path).href + "?mode=ro&immutable=1", "immutable")
  ).catch(() => undefined);
  if (!db) return [];
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=30;");
    const rows = db
      .prepare(`SELECT conversation_id, title, workspace_uris, last_modified_time
      FROM conversation_summaries WHERE coalesce(parent_conversation_id, '') = ''
      ORDER BY last_modified_time DESC LIMIT 10000`)
      .all();
    const result: SessionInfo[] = [];
    for (const row of rows as Record<string, unknown>[]) {
      const { conversation_id: id, title, workspace_uris: uris, last_modified_time: time } = row;
      if (
        typeof id !== "string" ||
        !desktopId.safeParse(id).success ||
        typeof title !== "string" ||
        !title.trim() ||
        typeof uris !== "string" ||
        typeof time !== "string"
      )
        continue;
      try {
        const workspaces = JSON.parse(uris);
        if (
          !Array.isArray(workspaces) ||
          workspaces.length !== 1 ||
          typeof workspaces[0] !== "string" ||
          !workspaces[0].startsWith("file:///")
        )
          continue;
        const cwd = fileURLToPath(workspaces[0]);
        const at = Date.parse(time.replace(" ", "T"));
        if (!Number.isFinite(at) || cwd.includes("\0")) continue;
        result.push({
          agent: "agy",
          id: desktopAgyPrefix + id,
          application: "antigravity",
          title: title.trim().slice(0, 200),
          cwd,
          createdAt: at,
          mtimeMs: at,
        });
      } catch {
        /* Skip incomplete or non-local workspace records. */
      }
    }
    return result;
  } catch {
    return [];
  } finally {
    db.close();
  }
}
