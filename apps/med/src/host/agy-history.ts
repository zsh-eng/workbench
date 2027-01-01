import { isAbsolute } from "node:path";
import { z } from "zod";
import { probeRpc } from "./codex-runner";
import { agentEnvironment, type RunnableAgent } from "./owned-sessions";
import type { SessionInfo } from "./session-search";
import { userHome } from "./service/discover";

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
