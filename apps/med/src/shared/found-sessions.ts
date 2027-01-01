import { z } from "zod";

/**
 * Agent sessions that Med finds by itself: Claude Code, Codex, and Pi sessions
 * that worked in a registered repository or one of its worktrees lately. The
 * thread list shows each one as a session thread, like the sessions that Med
 * runs or keeps.
 */
export type FoundAgent = "claude" | "codex" | "pi";

/** The thread list shows a found session when its transcript changed in the
 * last `FOUND_DAYS` days. `med thread find` and `med thread adopt` reach
 * sessions of any age. */
export const FOUND_DAYS = 7;

/** Whether the thread list shows found sessions, and the ones the reader hid. */
export const foundSettingsSchema = z.object({
  shown: z.boolean(),
  hidden: z.array(z.string()).max(500),
});
export type FoundSettings = z.infer<typeof foundSettingsSchema>;

/** `POST /api/found`: show or hide all found sessions, or hide one thread. */
export const foundUpdateSchema = z.object({
  shown: z.boolean().optional(),
  hide: z
    .object({
      id: z.string().regex(/^(?:claude|codex|pi)-[A-Za-z0-9_-]{1,128}$/, "Choose a found session."),
      hidden: z.boolean(),
    })
    .optional(),
});
export type FoundUpdate = z.infer<typeof foundUpdateSchema>;

/** `POST /api/sessions/find`: the sessions whose title, agent, first prompt, folder,
 * or ID has each word of `text`, newest first; or the sessions that `session`
 * names, by ID, by the start of an ID, or by transcript path. */
export const sessionFindSchema = z.object({
  desktopOnly: z.boolean().optional(),
  text: z.string().max(1000).optional(),
  /** Consecutive keystrokes may share a short-lived transcript listing. */
  interactive: z.boolean().optional(),
  /** Opt into partial results. Omit for a complete listing. */
  stage: z.enum(["recent", "local", "full"]).optional(),
  session: z.string().trim().min(1).max(4096).optional(),
  limit: z.number().int().min(1).max(500).optional(),
});
export type SessionFind = z.infer<typeof sessionFindSchema>;

/** The app that wrote the session, independent of the harness, current
 * writer lock, model and the mechanism available for continuing it. */
const desktopAppSchema = z.enum(["chatgpt", "claude", "antigravity"]);
export type DesktopApp = z.infer<typeof desktopAppSchema>;
export const desktopAppNames: Record<DesktopApp, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  antigravity: "Antigravity",
};

export const codexDesktopApp = (originator: unknown) =>
  originator === "Codex Desktop" ? ("chatgpt" as const) : undefined;

/** Local history of any age. No app means that the origin is unconfirmed. */
export const sessionEntrySchema = z.object({
  application: desktopAppSchema.optional(),
  agent: z.enum(["claude", "codex", "pi", "agy"]),
  id: z.string(),
  title: z.string(),
  /** The start of the user's first prompt, on one line. */
  prompt: z.string().optional(),
  /** The directory that the session runs in. */
  cwd: z.string().optional(),
  /** The transcript file. */
  path: z.string().optional(),
  createdAt: z.string(),
  /** When the transcript last changed. */
  updatedAt: z.string(),
  /** Codex keeps the rollouts of archived sessions in another folder. */
  archived: z.boolean().optional(),
  /** The registered repository that holds the session's directory. */
  repository: z.string().optional(),
  /** The session is a thread that Med keeps; `archived` when it is not a tab. */
  thread: z.object({ id: z.string(), archived: z.boolean().optional() }).optional(),
});
export type SessionEntry = z.infer<typeof sessionEntrySchema>;

/** `POST /api/sessions/adopt`: keeps one session in Med as a thread, as Keep
 * in Med does. `repo` gives the folder of an Antigravity conversation. */
export const sessionAdoptSchema = z.object({
  session: z.string().trim().min(1).max(4096),
  /** An Antigravity conversation, which Med continues: `session` is its ID,
   * and `repo` the folder that it runs in. */
  agent: z.literal("agy").optional(),
  repo: z.string().min(1).max(4096).optional(),
  title: z.string().trim().min(1).max(200).optional(),
});
export type SessionAdopt = z.infer<typeof sessionAdoptSchema>;

/** The answer to `POST /api/sessions/adopt`. */
export const sessionAdoptedSchema = z.object({
  /** The thread: the session's key. */
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  title: z.string(),
  /** False when Med kept the session already. */
  created: z.boolean(),
  /** The Claude Code or Codex session; an agy conversation has none. */
  session: sessionEntrySchema.optional(),
});
export type SessionAdopted = z.infer<typeof sessionAdoptedSchema>;

/** Desktop and the agy CLI have independent conversation stores. A Desktop
 * history must never be passed to the CLI as a resumable session. */
export const desktopAgyPrefix = "agy-desktop-";
export const isDesktopAgy = (id: string) => id.startsWith(desktopAgyPrefix);
