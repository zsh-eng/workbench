import { z } from "zod";
import { generatedMarkSchema } from "../../shared/generated";
import {
  apiErrorMessage,
  comparisonSchema,
  guideCommentRefSchema,
  noteAuthorSchema,
} from "../../shared/protocol";
import { savedCommitSchema } from "../../shared/review-guide";
import type { RouteContract } from "../../shared/routes";
import { browserFetch, liveStream } from "./live";

const worktreeSchema = z.object({
  path: z.string(),
  head: z.string(),
  branch: z.string(),
  bare: z.boolean().optional(),
  linked: z.boolean().optional(),
});
export const branchesSchema = z.array(
  z.object({
    name: z.string(),
    head: z.string(),
    worktreePath: z.string().optional(),
    current: z.boolean(),
  }),
);
export const registeredRepositorySchema = z.object({
  id: z.string(),
  path: z.string(),
  name: z.string(),
  branches: branchesSchema,
  worktrees: z.array(worktreeSchema),
  defaultBranch: z.string().optional(),
  error: z.string().optional(),
});
export const repositoriesSchema = z.object({
  repositories: z.array(registeredRepositorySchema),
});
export const sessionSchema = z.object({
  protocol: z.literal(1),
  repository: z.object({
    path: z.string(),
    name: z.string(),
    head: z.string(),
    branch: z.string(),
    shallow: z.boolean(),
    git: z.boolean().optional(),
  }),
  worktrees: z.array(worktreeSchema),
  repositoryId: z.string().optional(),
  repositories: z.array(registeredRepositorySchema).optional(),
  initialComparison: comparisonSchema.optional(),
});
export const historySchema = z.object({
  commits: z.array(
    z.object({
      id: z.string(),
      parents: z.array(z.string()),
      subject: z.string(),
      author: z.string(),
      timestamp: z.number(),
      refs: z.array(z.string()),
    }),
  ),
  cursor: z.string().nullable(),
  hasMore: z.boolean(),
});
export const commitDetailsSchema = z.object({
  id: z.string(),
  body: z.string(),
  coAuthors: z.array(z.string()),
  files: z.number(),
  additions: z.number(),
  deletions: z.number(),
});
/** A branch's own commits since its base, oldest first. */
export const branchCommitsSchema = z.object({
  commits: z.array(savedCommitSchema),
  more: z.boolean(),
});
export const revealSchema = z.object({ revealed: z.literal(true) });
/** Open in's editors, the code host's page of the checkout's branch, and
 * the settings' other links, each with {path} and {line} to fill. */
export const openInSchema = z.object({
  editors: z.array(z.object({ id: z.string(), name: z.string() })),
  host: z
    .union([
      z.object({ name: z.string(), base: z.string().url() }),
      z.object({ name: z.string(), push: z.literal(true) }),
    ])
    .nullable(),
  links: z
    .array(
      z.union([
        z.object({ name: z.string(), template: z.string() }),
        z.object({ name: z.string(), push: z.literal(true) }),
      ]),
    )
    .default([]),
});
export type OpenInLinks = z.infer<typeof openInSchema>;
/** For Settings: the sources' code hosts, and every editor found. */
export const openInHostsSchema = z.object({
  hosts: z.array(z.object({ host: z.string(), repositories: z.number(), github: z.boolean() })),
  editors: z.array(z.object({ id: z.string(), name: z.string(), usage: z.string().optional() })),
});
export type OpenInHosts = z.infer<typeof openInHostsSchema>;
const pullRequestCommentSchema = z.object({
  id: z.number(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string(),
  draft: z.boolean().optional(),
});
export const pullRequestCommentsSchema = z.object({
  url: z.string(),
  head: z.string(),
  pull: z
    .object({
      number: z.number(),
      title: z.string(),
      author: z.string(),
      state: z.enum(["open", "draft", "merged", "closed"]),
    })
    .optional(),
  fetchedAt: z.number(),
  threads: z.array(
    z.object({
      id: z.number(),
      path: z.string(),
      side: z.enum(["old", "new"]),
      line: z.number().nullable(),
      startLine: z.number().nullable(),
      originalLine: z.number().nullable(),
      comments: z.array(pullRequestCommentSchema),
    }),
  ),
  conversation: z.array(pullRequestCommentSchema),
  reviews: z.array(pullRequestCommentSchema.extend({ state: z.string() })),
});
export const livePullRequestSchema = z.object({
  url: z.string(),
  number: z.number(),
  title: z.string(),
  author: z.string(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  body: z.string(),
  base: z.string(),
  head: z.string(),
  labels: z.array(z.object({ name: z.string(), color: z.string().optional() })),
  checks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      workflow: z.string().optional(),
      event: z.string().optional(),
      outcome: z.enum(["failed", "pending", "cancelled", "passed", "skipped"]),
      state: z.string(),
      startedAt: z.string().nullable(),
      completedAt: z.string().nullable(),
      url: z.string().optional(),
      job: z.number().optional(),
    }),
  ),
  reviewers: z.array(
    z.object({ name: z.string(), team: z.boolean().optional(), state: z.string() }),
  ),
  merge: z.object({
    mergeable: z.string(),
    status: z.string(),
    decision: z.string().nullable(),
    behindBy: z.number().optional(),
    mergedBy: z.string().optional(),
    endedAt: z.string().optional(),
  }),
  budget: z.object({ remaining: z.number(), limit: z.number(), resetAt: z.number() }).optional(),
  fetchedAt: z.number(),
});
export const pullRequestCheckLogSchema = z.object({ text: z.string(), skipped: z.number() });
export const reviewSchema = z.object({
  id: z.string(),
  repo: z.string(),
  comparison: comparisonSchema,
  base: z.string(),
  head: z.string(),
  label: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      previousPath: z.string().optional(),
      status: z.string(),
      additions: z.number(),
      deletions: z.number(),
      binary: z.boolean(),
      tooLarge: z.boolean().optional(),
      untracked: z.boolean().optional(),
      // A mark of a kind that this page does not know falls back to the path rule.
      generated: z
        .union([generatedMarkSchema, z.literal(false)])
        .optional()
        .catch(undefined),
    }),
  ),
  patch: z.string(),
  warnings: z.array(z.string()),
  metrics: z.object({
    gitMs: z.number(),
    totalMs: z.number(),
    patchBytes: z.number(),
    cacheHit: z.boolean(),
  }),
  headCommit: z.string().optional(),
  uncommitted: z.array(z.string()).optional(),
});
export const notesSchema = z.object({
  reviewId: z.string(),
  revision: z.number().int().nonnegative(),
  notes: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      side: z.enum(["old", "new"]),
      line: z.number().int().positive(),
      endLine: z.number().int().positive().optional(),
      text: z.string(),
      parentId: z.string().optional(),
      guideComment: guideCommentRefSchema.optional(),
      createdAt: z.string(),
      updatedAt: z.string(),
      resolution: z.enum(["active", "stale", "orphaned"]).optional(),
      author: noteAuthorSchema.optional(),
    }),
  ),
  hidden: z.number().int().nonnegative().optional(),
});
export const sourceSchema = z.object({
  reviewId: z.string(),
  path: z.string(),
  old: z.string(),
  new: z.string(),
});
export const eventSchema = z.object({
  type: z.enum(["ready", "changed"]),
  repo: z.string(),
  revision: z.number().int().nonnegative(),
  gitChanged: z.boolean().optional(),
});

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The host's code for the error, such as "grafana-not-set". */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Med did not answer in full: nothing listens on its port, or the host
 * closed, as in a restart, before its answer ended. */
export const unanswered = (error: unknown) =>
  error instanceof TypeError || error instanceof SyntaxError;

/** The code in the host's error answer, `{ error: { code, message } }`. */
function errorCode(body: unknown) {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : undefined;
}

export function createApi(fetcher: typeof fetch, token: string) {
  const headers = (input?: HeadersInit) => {
    const result = new Headers(input);
    if (token) result.set("Authorization", `Bearer ${token}`);
    return result;
  };
  async function json<T>(url: string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
    const response = await fetcher(url, { ...init, headers: headers(init.headers) });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      throw new HttpError(
        apiErrorMessage(body) ?? `Request failed (${response.status}).`,
        response.status,
        errorCode(body),
      );
    }
    const result = schema.safeParse(await response.json());
    if (!result.success) throw new Error("The server returned an invalid response.");
    return result.data;
  }
  return {
    json,
    /** Calls a route by its shared contract: the input goes in the query of
     * a GET or the body of a POST, and the answer is parsed with its output. */
    call<C extends RouteContract>(
      route: C,
      input: z.input<C["input"]>,
      signal?: AbortSignal,
    ): Promise<z.output<C["output"]>> {
      const output = route.output as z.ZodType<z.output<C["output"]>>;
      if (route.method === "GET") {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(
          input as Record<string, string | number | boolean | undefined>,
        ))
          if (value !== undefined) query.set(key, String(value));
        return json(`${route.path}?${query}`, output, { signal });
      }
      return json(route.path, output, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal,
      });
    },
    stream(url: string, signal: AbortSignal) {
      if (fetcher === browserFetch) return liveStream(token, url, signal);
      return fetcher(url, { headers: headers({ Accept: "text/event-stream" }), signal });
    },
  };
}
