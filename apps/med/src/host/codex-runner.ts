import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import {
  AGENT_CAPABILITIES,
  type AgentChoices,
  type OwnedCommand,
  OwnedPermission,
  OwnedQuestion,
  OwnedSetting,
  OwnedState,
} from "../shared/owned-session";
import type { AgentSession } from "../shared/saved-review";
import { COMPACT_COMMAND, compactsPast, isCompact } from "./auto-compact";
import { attachHeld, forgetLog, startHeld, type HeldAgent, type HeldEvents } from "./held-agent";
import { createJsonRpc, parseRpc, RpcError, type JsonRpc } from "./json-rpc";
import {
  agentEnvironment,
  createState,
  kept,
  lastLines,
  type OwnedRunner,
  type RunnableAgent,
} from "./owned-sessions";
import { HostError } from "./runtime/errors";
import { userHome } from "./service/discover";

// Codex through its app-server: `codex app-server`, JSON-RPC 2.0 over stdio,
// from the binary that the user installed (docs/AGENT_WORKSPACES.md). Med
// starts and resumes a thread, sends turns (`turn/start`), steers the one
// that runs (`turn/steer`), interrupts it, and answers Codex's approval
// requests with cards. The thread's rollout in ~/.codex/sessions is the
// thread's history, as for a session that Med finds; Med adds the reply
// that streams (`item/agentMessage/delta`) until the rollout has it.
// Subagents are child threads, which the rollout reader nests.
//
// Codex names a new thread, so the holder of a new thread's process has a
// key of Med's own until the next start, which uses the thread's ID.
//
// The method names and shapes are Codex 0.160's, from `codex app-server
// generate-ts` and a recorded session (tests/fixtures/agents/codex-app-server.jsonl).
// T3 Code drives the same server (github.com/pingdotgg/t3code, MIT,
// apps/server/src/provider/CodexProvider.ts); Med's runner is its own.

/** A model that Codex offers (`model/list`). */
export interface CodexModel {
  id: string;
  name: string;
  description?: string;
  efforts: string[];
  defaultEffort?: string;
  isDefault?: boolean;
}

const CLIENT = { name: "med", title: "Med", version: "1" };
/** Notifications that Med does not read; Codex leaves them out of the log. */
const QUIET = [
  "turn/moderationMetadata",
  "item/reasoning/textDelta",
  "item/reasoning/summaryTextDelta",
  "item/reasoning/summaryPartAdded",
  "item/commandExecution/outputDelta",
  "item/fileChange/outputDelta",
  "process/outputDelta",
  "rawResponseItem/completed",
  "rawResponse/completed",
  "account/rateLimits/updated",
  "mcpServer/startupStatus/updated",
  "remoteControl/status/changed",
];
const initialize = {
  clientInfo: CLIENT,
  capabilities: {
    experimentalApi: true,
    requestAttestation: false,
    optOutNotificationMethods: QUIET,
  },
};

type Json = Record<string, any>;
const record = (value: unknown): Json | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : undefined;

function modelsOf(result: unknown): CodexModel[] {
  const data = Array.isArray(record(result)?.data) ? (record(result)!.data as unknown[]) : [];
  return data.flatMap((raw) => {
    const model = record(raw);
    if (!model || model.hidden || typeof model.id !== "string") return [];
    const efforts = Array.isArray(model.supportedReasoningEfforts)
      ? model.supportedReasoningEfforts.flatMap((entry: unknown) =>
          typeof record(entry)?.reasoningEffort === "string"
            ? [record(entry)!.reasoningEffort]
            : [],
        )
      : [];
    return [
      {
        id: model.id,
        name: typeof model.displayName === "string" ? model.displayName : model.id,
        ...(typeof model.description === "string" ? { description: model.description } : {}),
        efforts,
        ...(typeof model.defaultReasoningEffort === "string"
          ? { defaultEffort: model.defaultReasoningEffort }
          : {}),
        ...(model.isDefault ? { isDefault: true } : {}),
      },
    ];
  });
}

function skillsOf(result: unknown): { commands: OwnedCommand[]; paths: Map<string, string> } {
  const root = record(result);
  const buckets = Array.isArray(root?.data)
    ? root.data.flatMap((entry: unknown) =>
        Array.isArray(record(entry)?.skills) ? (record(entry)!.skills as unknown[]) : [],
      )
    : Array.isArray(root?.skills)
      ? root.skills
      : [];
  const seen = new Set<string>();
  const commands: OwnedCommand[] = [];
  const paths = new Map<string, string>();
  for (const raw of buckets) {
    const skill = record(raw);
    if (!skill || skill.enabled === false || typeof skill.name !== "string") continue;
    const name = skill.name.replace(/^[/$]/, "").trim();
    if (!name || seen.has(name) || name === COMPACT_COMMAND.name) continue;
    seen.add(name);
    if (typeof skill.path === "string" && skill.path) paths.set(name, skill.path);
    commands.push({
      name,
      description:
        typeof skill.shortDescription === "string" && skill.shortDescription
          ? skill.shortDescription
          : typeof skill.description === "string"
            ? skill.description
            : "",
      kind: "skill",
    });
  }
  return { commands, paths };
}

/** A one-shot app-server without a thread, holder or log. */
export async function probeServer<T>(
  agent: Pick<RunnableAgent, "command" | "args">,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout: number,
  read: (rpc: JsonRpc) => Promise<T>,
) {
  return probeRpc(agent, "app-server", cwd, env, timeout, async (rpc) => {
    await rpc.request("initialize", initialize);
    rpc.notify("initialized", undefined);
    return read(rpc);
  });
}

/** Bounded read-only probe. Only the caller speaks the agent's protocol. */
export async function probeRpc<T>(
  agent: Pick<RunnableAgent, "command" | "args">,
  mode: "app-server" | "acp",
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout: number,
  read: (rpc: JsonRpc) => Promise<T>,
) {
  const child = spawn(agent.command, [...agent.args, mode], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  try {
    return await new Promise<T | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), timeout);
      const done = (result?: T) => {
        clearTimeout(timer);
        resolve(result);
      };
      child.on("error", () => done());
      child.on("exit", () => done());
      child.stdin.on("error", () => {});
      const rpc = createJsonRpc((line) => child.stdin.write(`${line}\n`), {
        request: async () => {
          throw new RpcError("Med does not answer this.", -32601);
        },
        notify() {},
      });
      createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) =>
        rpc.receive(line),
      );
      void read(rpc).then(done, () => done());
    });
  } finally {
    child.kill("SIGTERM");
    if (child.exitCode === null && child.signalCode === null) {
      const kill = setTimeout(() => child.kill("SIGKILL"), 1000);
      kill.unref();
      child.once("exit", () => clearTimeout(kill));
    }
  }
}

/** Model discovery does not start a thread or run a model. */
export async function probeCodex(agent: Pick<RunnableAgent, "command" | "args">) {
  return (
    (await probeServer(agent, userHome(), agentEnvironment(), 20_000, async (rpc) =>
      modelsOf(await rpc.request("model/list", {})),
    )) ?? []
  );
}

const EFFORT_FEATURE = "step_model_switching";
// config/read can include unrelated private settings. Never send it through
// a holder (whose protocol is recorded), and keep only the opt-in decision.
// Probe alongside launch. Unsupported or slow discovery leaves Codex alone.
const probeLiveEffort = (agent: RunnableAgent, cwd: string, env: NodeJS.ProcessEnv) =>
  probeServer(agent, cwd, env, 1_000, async (rpc) => {
    const list = await rpc.request<Json>("experimentalFeature/list", { names: [EFFORT_FEATURE] });
    const feature =
      Array.isArray(list?.data) && list.data.find((entry: Json) => entry?.name === EFFORT_FEATURE);
    if (
      feature?.enabled !== false ||
      feature.defaultEnabled !== false ||
      !["underDevelopment", "beta"].includes(feature.stage)
    )
      return;
    const result = await rpc.request<Json>("config/read", { cwd, excludeOrigins: true });
    const config = record(result?.config);
    if (!config || (config.features !== undefined && !record(config.features))) return;
    const configured = config.features?.[EFFORT_FEATURE];
    if (configured === false) return "off";
    if (configured === undefined) return "enable";
  }).catch(() => undefined);

/** Codex's approval and sandbox presets, as its `/approvals` names them. */
const CODEX_MODES = [
  {
    value: "default",
    name: "Default permissions",
    description: "Use your Codex approval and file access rules",
  },
  { value: "untrusted", name: "Ask", description: "Ask before commands that Codex does not trust" },
  { value: "auto", name: "Auto", description: "Work in the checkout; ask before going outside it" },
  { value: "read-only", name: "Read only", description: "Read and answer; ask before any change" },
  {
    value: "full-access",
    name: "Full access",
    description: "Run every command, with network access, without asking",
    confirm:
      "Codex will edit any file and run any command, with network access, without asking, until you change the mode. Use it only where a mistake costs nothing, such as a throwaway clone.",
  },
];

/** What a mode asks of Codex at a thread's start, and of a turn after a change. */
function modePolicy(mode: string) {
  switch (mode) {
    case "untrusted":
      return { approvalPolicy: "untrusted", sandbox: "workspace-write" } as const;
    case "auto":
      return { approvalPolicy: "on-request", sandbox: "workspace-write" } as const;
    case "read-only":
      return { approvalPolicy: "on-request", sandbox: "read-only" } as const;
    case "full-access":
      return { approvalPolicy: "never", sandbox: "danger-full-access" } as const;
    default:
      return undefined;
  }
}
const sandboxPolicy = (sandbox: "workspace-write" | "read-only" | "danger-full-access") =>
  sandbox === "danger-full-access"
    ? { type: "dangerFullAccess" }
    : sandbox === "read-only"
      ? { type: "readOnly", networkAccess: false }
      : {
          type: "workspaceWrite",
          writableRoots: [],
          networkAccess: false,
          excludeTmpdirEnvVar: false,
          excludeSlashTmp: false,
        };

/** How long to wait for a turn ID before steering or changing effort. */
const TURN_WAIT_MS = 10_000;

// Codex 0.180's experimental turn/settings/update. Older servers either
// report method-not-found or reject the method while decoding the request.
// Other invalid requests (including a rejected effort) are real errors.
const UPDATE_EFFORT = "turn/settings/update";
const DISABLED_EFFORT = "Live effort changes are disabled in this Codex session.";
function deferredEffort(error: RpcError) {
  if (
    error.code === -32600 &&
    error.message === `turn settings updates require the ${EFFORT_FEATURE} feature`
  )
    return DISABLED_EFFORT;
  if (
    error.code === -32601 ||
    (error.code === -32600 &&
      (error.message.includes(`unknown variant \`${UPDATE_EFFORT}\``) ||
        error.message.includes(`${UPDATE_EFFORT} requires experimentalApi capability`)))
  )
    return "This Codex session can only change effort between turns.";
}

const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const effortName = (level: string) =>
  level === "xhigh" ? "Extra high" : level === "none" ? "None" : capitalized(level);

/** A card's choices for an approval: Codex's decisions. */
const APPROVE: OwnedPermission["options"] = [
  { id: "accept", name: "Allow", kind: "allow_once" },
  { id: "acceptForSession", name: "Allow for this session", kind: "allow_always" },
  { id: "decline", name: "Deny", kind: "reject_once" },
];

/** A user prompt as Codex's input: images as data URLs, optional skill invocation, then text. */
const inputOf = (
  text: string,
  images: { data: string; mimeType: string }[] = [],
  skills?: { known: ReadonlySet<string>; paths: ReadonlyMap<string, string> },
) => {
  const items: Record<string, unknown>[] = images.map((image) => ({
    type: "image",
    url: `data:${image.mimeType};base64,${image.data}`,
  }));
  const trimmed = text.trimStart();
  const lead = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  const skillName = lead?.[1];
  if (skillName && skills?.known.has(skillName)) {
    const path = skills.paths.get(skillName);
    const rest = lead?.[2] ?? "";
    if (path) {
      items.push({ type: "skill", name: skillName, path });
      if (rest.trim()) items.push({ type: "text", text: rest, text_elements: [] });
      return items;
    }
    const rewritten = rest ? `$${skillName} ${rest}` : `$${skillName}`;
    items.push({ type: "text", text: rewritten, text_elements: [] });
    return items;
  }
  if (text) items.push({ type: "text", text, text_elements: [] });
  return items;
};

export interface CodexOptions {
  /** The folder of the agents' holders and their logs. */
  holders: string;
  /** A thread that exists: Med resumes it (`thread/resume`) when it starts
   * the agent, with its next prompt. Without it, Med starts a new thread. */
  thread?: string;
  /** The holder that runs the thread now, when its key is not the thread's. */
  holder?: string;
  /** The holder's key changed, to keep with the session's record. */
  onHolder?(key: string): void;
  env?: () => Record<string, string>;
  /** Med's autocompact for Codex (agent-defaults.ts), read when the thread
   * starts or resumes, as its model_auto_compact_token_limit, and at each
   * turn's end (auto-compact.ts). */
  autoCompact?: () => number | undefined;
  /** The model, effort, and mode to start with. */
  choices?: AgentChoices;
  models?: CodexModel[] | Promise<CodexModel[]>;
  /** A session from before the host restarted: attach to its holder. */
  attach?: boolean;
  halt?: OwnedState["halt"];
  /** Whether another process, such as Codex Desktop, has the thread open. */
  elsewhere?(threadId: string): Promise<boolean>;
}

/**
 * A Codex thread that Med runs. `attached` settles when the thread has its
 * ID: at once for a thread that exists, or after `thread/start`.
 */
export function startCodex(agent: RunnableAgent, cwd: string, options: CodexOptions): OwnedRunner {
  const session: AgentSession = { agent: "codex", id: options.thread ?? "", cwd };
  const store = createState({
    sessionId: session.id,
    preset: agent.id,
    name: agent.name,
    status: options.thread ? "idle" : "starting",
    settings: [],
    // Codex's /compact is `thread/compact/start`; discovered skills join on launch.
    commands: [{ ...COMPACT_COMMAND, kind: "builtin" }],
    turns: 0,
    capabilities: AGENT_CAPABILITIES.codex,
    images: true,
  });
  let holderKey = options.holder ?? options.thread ?? randomUUID();
  let held: HeldAgent | undefined;
  let active: object | undefined;
  let replaying = false;
  let stopping = false;
  // Med's autocompact past the limit that the thread started with
  // (auto-compact.ts): the turn's compaction, and whether Med or the user
  // asked for one.
  const compacts = compactsPast();
  let startedWith: number | undefined;
  let compactedFrom: number | undefined;
  let compactAsked = false;
  /** The thread is loaded in the app-server that runs now. */
  let loaded = false;
  let turnId: string | undefined;
  let startingTurn: Json | undefined;
  let turnModel: string | undefined;
  let turnEffort: string | undefined;
  let defaults: { model?: string; effort?: string } = {};
  let effortChange: Pick<OwnedSetting, "applies" | "notice"> | undefined;
  let effortDisabled = false;
  let models: CodexModel[] = Array.isArray(options.models) ? options.models : [];
  const skillState = { known: new Set<string>(), paths: new Map<string, string>() };
  const wanted = options.choices ?? {};
  let chosen = {
    model: wanted.model ?? "default",
    effort: wanted.effort ?? "default",
    resetEffort: false,
    mode: wanted.mode ?? "default",
  };
  /** The mode changed since Codex last heard it: the next turn says so. */
  let modeChanged = false;
  /** The thread's policy when it opened, from Codex's config. */
  let ownPolicy: { approvalPolicy: string; sandboxPolicy: Json } | undefined;
  let streaming: OwnedState["streaming"];
  let streamTimer: ReturnType<typeof setTimeout> | undefined;
  /** Approval requests that wait for the user, by the card's ID. */
  const asking = new Map<
    string,
    { method: string; params: Json; resolve(result: unknown): void; questions?: Json[] }
  >();

  const selectedModel = () =>
    models.find(
      (entry) => entry.id === (chosen.model === "default" ? defaults.model : chosen.model),
    ) ?? models.find((entry) => entry.isDefault);
  // Null and omission both *keep* a prior override. Only an explicit reset
  // should send the opening configuration (or the model's advertised default).
  const defaultEffort = () => {
    const model = selectedModel();
    return [model?.id === defaults.model ? defaults.effort : undefined, model?.defaultEffort].find(
      (level) => level && model?.efforts.includes(level),
    );
  };
  // Keep the running choice while browsing models. Only a prompt commits
  // the fallback when the new model cannot accept that effort.
  const incompatible = (model: CodexModel | undefined) =>
    chosen.effort !== "default" && model && !model.efforts.includes(chosen.effort);
  const settings = (): OwnedSetting[] => {
    const model = selectedModel();
    const fallback = incompatible(model);
    const change =
      fallback && turnEffort
        ? {
            applies: "next" as const,
            notice: `${effortName(turnEffort)} remains active. The selected model will use its default effort.`,
          }
        : effortChange;
    return [
      ...(models.length
        ? [
            {
              id: "model",
              name: "Model",
              category: "model" as const,
              value: models.some((entry) => entry.id === chosen.model) ? chosen.model : "default",
              options: [
                { value: "default", name: "Codex's default" },
                ...models.map((entry) => ({
                  value: entry.id,
                  name: entry.name,
                  ...(entry.description ? { description: entry.description } : {}),
                })),
              ],
            },
          ]
        : []),
      ...(model?.efforts.length
        ? [
            {
              id: "effort",
              name: "Effort",
              category: "effort" as const,
              ...change,
              value: fallback ? "default" : chosen.effort,
              options: [
                { value: "default", name: "Default effort" },
                ...model.efforts.map((level) => ({ value: level, name: effortName(level) })),
              ],
            },
          ]
        : []),
      {
        id: "mode",
        name: "Permissions",
        category: "mode" as const,
        value: CODEX_MODES.some((entry) => entry.value === chosen.mode) ? chosen.mode : "default",
        options: CODEX_MODES,
        cycle: ["untrusted", "auto", "read-only"],
      },
    ];
  };
  store.set({ settings: settings(), ...(options.halt ? { halt: options.halt } : {}) });
  void Promise.resolve(options.models).then((offered) => {
    if (models.length || !offered?.length) return;
    models = offered;
    store.set({ settings: settings() });
  });

  // The holder may still have the last turn's checkpoint. Preserve changes
  // for the next turn in order, including those made while an approval waits.
  const chooseForNextTurn = (id: "model" | "mode", value: string) => {
    if (id === "model") chosen.model = value;
    else if (CODEX_MODES.some((entry) => entry.value === value)) {
      chosen.mode = value;
      modeChanged = true;
    }
    store.set({ settings: settings() });
  };
  const commitModel = () => {
    if (incompatible(selectedModel())) {
      chosen.effort = "default";
      chosen.resetEffort = true;
    }
  };

  const chooseEffort = (value: string, change?: typeof effortChange) => {
    chosen.effort = value;
    chosen.resetEffort = value === "default";
    effortChange = change;
    store.set({ settings: settings() });
  };

  // A queued prompt must see the result even if turn/completed arrives
  // first. Keep the request in the holder log until its answer, so that a
  // reconnect can pick it up without sending it again.
  let waitingForTurn = false;
  let pendingEffort:
    | {
        params: Json;
        value: string;
        done: Promise<HostError | undefined>;
        finish(error?: HostError): void;
      }
    | undefined;
  const cancelEffort = (error?: HostError) => {
    pendingEffort?.finish(error);
    pendingEffort = undefined;
  };
  const expectEffort = (params: Json, value: string) => {
    let finish!: (error?: HostError) => void;
    const done = new Promise<HostError | undefined>((resolve) => {
      const timer = setTimeout(() => {
        if (pendingEffort?.params !== params) return;
        held?.record({ effortExpired: true });
        cancelEffort(
          new HostError("agent-error", "Codex did not confirm the effort change. Try again.", 502),
        );
      }, TURN_WAIT_MS);
      finish = (error) => {
        clearTimeout(timer);
        resolve(error);
      };
    });
    pendingEffort = { params, value, done, finish };
    return done;
  };

  const effortAnswered = (params: Json | undefined, result?: Json, error?: RpcError) => {
    const request = pendingEffort;
    if (!request || request.params !== params) return;
    pendingEffort = undefined;
    if (!active || stopping)
      return request.finish(new HostError("agent-error", "Codex stopped.", 502));
    const notice = error
      ? deferredEffort(error)
      : result?.status === "targetUnavailable"
        ? "Codex could not change this turn."
        : undefined;
    if (!notice && result?.status !== "applied")
      return request.finish(
        new HostError(
          "agent-error",
          error?.message ?? "Codex did not confirm the effort change.",
          502,
        ),
      );
    const live = store.get().status === "working" && turnId === request.params.turnId;
    if (live && !notice) turnEffort = request.params.effort;
    chooseEffort(
      request.value,
      live ? (notice ? { applies: "next", notice } : { applies: "live" }) : undefined,
    );
    request.finish();
  };

  const write = (line: string) => {
    if (!replaying) held?.write(line);
  };
  const flushStreaming = () => {
    streamTimer = undefined;
    store.set({ streaming });
  };
  const clearTurn = () => {
    clearTimeout(streamTimer);
    streamTimer = undefined;
    streaming = undefined;
    turnId = undefined;
    startingTurn = undefined;
    turnModel = undefined;
    turnEffort = undefined;
    if (!effortChange && !store.get().settings.some((setting) => setting.applies)) return;
    effortChange = undefined;
    return { settings: settings() };
  };
  const ours = (params: Json | undefined) => !params?.threadId || params.threadId === session.id;
  const fail = (error: unknown) =>
    store.set({ error: error instanceof Error ? error.message : String(error) });

  /** The card for an approval request, and its choices. */
  const card = (id: string, method: string, params: Json): OwnedPermission | undefined => {
    if (method === "item/commandExecution/requestApproval")
      return {
        id,
        title: `${agent.name} wants to run a command`,
        detail: [params.command, params.reason]
          .filter((part) => typeof part === "string")
          .join("\n"),
        options: APPROVE,
      };
    if (method === "item/fileChange/requestApproval")
      return {
        id,
        title: `${agent.name} wants to edit files`,
        ...(params.reason || params.grantRoot
          ? { detail: String(params.reason ?? `Write in ${params.grantRoot}`) }
          : {}),
        options: APPROVE,
      };
    if (method === "item/permissions/requestApproval")
      return {
        id,
        title: `${agent.name} asks for more access`,
        detail: [params.reason, JSON.stringify(params.permissions)].filter(Boolean).join("\n"),
        options: APPROVE,
      };
    if (method === "item/tool/requestUserInput") {
      const questions = (Array.isArray(params.questions) ? params.questions : []).flatMap(
        (raw: unknown): OwnedQuestion[] => {
          const question = record(raw);
          if (!question || typeof question.question !== "string" || question.isSecret) return [];
          return [
            {
              question: question.question,
              ...(typeof question.header === "string" ? { header: question.header } : {}),
              options: (Array.isArray(question.options) ? question.options : []).flatMap(
                (option: unknown) =>
                  typeof record(option)?.label === "string"
                    ? [
                        {
                          label: record(option)!.label,
                          ...(typeof record(option)!.description === "string"
                            ? { description: record(option)!.description }
                            : {}),
                        },
                      ]
                    : [],
              ),
            },
          ];
        },
      );
      if (!questions.length) return undefined;
      return {
        id,
        title: `${agent.name} asks`,
        options: [
          { id: "answer", name: "Answer", kind: "allow_once" },
          { id: "decline", name: "Skip", kind: "reject_once" },
        ],
        questions,
      };
    }
    return undefined;
  };
  /** The answer to an approval request, for the user's choice. */
  const reply = (
    method: string,
    params: Json,
    option: string,
    answers?: Record<string, string>,
  ) => {
    if (method === "item/tool/requestUserInput") {
      if (option !== "answer") return { answers: {} };
      const result: Record<string, { answers: string[] }> = {};
      for (const raw of Array.isArray(params.questions) ? params.questions : []) {
        const question = record(raw);
        const answer = question && answers?.[String(question.question)]?.trim();
        if (!question || typeof question.id !== "string" || !answer) continue;
        // Choices come joined with ", "; a typed answer stays whole.
        const labels = new Set(
          (Array.isArray(question.options) ? question.options : []).map((option: unknown) =>
            String(record(option)?.label),
          ),
        );
        const parts = answer.split(", ");
        result[question.id] = {
          answers: parts.length > 1 && parts.every((part) => labels.has(part)) ? parts : [answer],
        };
      }
      return { answers: result };
    }
    if (method === "item/permissions/requestApproval")
      return option === "decline" || option === "cancel"
        ? { permissions: {}, scope: "turn" }
        : {
            permissions: {
              ...(params.permissions?.network ? { network: params.permissions.network } : {}),
              ...(params.permissions?.fileSystem
                ? { fileSystem: params.permissions.fileSystem }
                : {}),
            },
            scope: option === "acceptForSession" ? "session" : "turn",
          };
    return {
      decision: ["accept", "acceptForSession", "decline", "cancel"].includes(option)
        ? option
        : "decline",
    };
  };
  const showNext = () => {
    const [id, next] = [...asking][0] ?? [];
    store.set({ permission: id && next ? card(id, next.method, next.params) : undefined });
  };

  const rpc: JsonRpc = createJsonRpc(write, {
    request(method, raw) {
      const params = record(raw) ?? {};
      const id = String(params.itemId ?? params.approvalId ?? randomUUID());
      if (!card(id, method, params)) {
        if (method === "mcpServer/elicitation/request")
          return Promise.resolve({ action: "decline", content: null, _meta: null });
        return Promise.reject(new RpcError(`Med does not offer ${method}.`, -32601));
      }
      return new Promise((resolve) => {
        asking.set(id, { method, params, resolve });
        showNext();
      });
    },
    notify(method, raw) {
      if (method === "skills/changed") {
        if (!replaying) void call("skills/list", { cwds: [cwd] }).catch(() => undefined);
        return;
      }
      const params = record(raw);
      if (!ours(params)) return;
      switch (method) {
        case "thread/started":
          return;
        case "turn/started":
          turnId = String(params?.turn?.id ?? "") || turnId;
          store.set({ status: "working", error: undefined });
          return;
        case "turn/completed": {
          const turn = record(params?.turn);
          if (turnId && turn?.id && turn.id !== turnId) return;
          const cleared = clearTurn();
          // Approvals of the turn have no use now.
          for (const entry of asking.values())
            entry.resolve(reply(entry.method, entry.params, "cancel"));
          asking.clear();
          const end = { compacted: compactedFrom, asked: compactAsked };
          compactedFrom = undefined;
          compactAsked = false;
          // Past Med's autocompact the thread goes on working, so that a
          // queued message waits for the compaction.
          const compact =
            !replaying &&
            store.get().status !== "exited" &&
            compactAfter(end, turn?.status === "completed");
          store.set({
            status: store.get().status === "exited" ? "exited" : compact ? "working" : "idle",
            ...cleared,
            streaming: undefined,
            permission: undefined,
            ...(turn?.status === "failed"
              ? { error: String(turn.error?.message ?? "The turn failed.") }
              : { error: undefined }),
          });
          if (!replaying && !pendingEffort)
            held?.checkpoint({
              state: kept(store.get()),
              chosen,
              models,
              defaults,
              effortDisabled,
              modeChanged,
              ownPolicy,
              thread: session.id,
              lastId: rpc.last(),
            });
          if (compact) void compactNow(false).catch(() => {});
          return;
        }
        case "item/started": {
          const item = record(params?.item);
          if (item?.type === "agentMessage")
            streaming = { id: String(item.id ?? randomUUID()), text: "" };
          // A compaction: Med's, the user's /compact, or Codex's own.
          if (item?.type === "contextCompaction" && !replaying)
            compactedFrom = store.get().context?.used ?? 0;
          return;
        }
        case "item/agentMessage/delta":
          if (!streaming || streaming.id !== params?.itemId)
            streaming = { id: String(params?.itemId ?? randomUUID()), text: "" };
          streaming = { ...streaming, text: streaming.text + String(params?.delta ?? "") };
          streamTimer ??= setTimeout(flushStreaming, 80);
          return;
        case "item/completed": {
          const item = record(params?.item);
          if (item?.type === "agentMessage") {
            const id = String(item.id ?? streaming?.id ?? randomUUID());
            const text = typeof item.text === "string" ? item.text : (streaming?.text ?? "");
            if (text.trim()) {
              clearTimeout(streamTimer);
              streamTimer = undefined;
              streaming = { id, text, ended: true };
              flushStreaming();
            }
          }
          return;
        }
        case "thread/tokenUsage/updated": {
          const usage = record(params?.tokenUsage);
          // After a compaction Codex says 0, until the next request tells the size.
          const used = Number(usage?.last?.inputTokens);
          const total = Number(usage?.modelContextWindow);
          if (used > 0 && total > 0) store.set({ context: { used, total } });
          return;
        }
        case "error":
          if (params?.willRetry) return;
          return fail(params?.error?.message ?? "Codex reported an error.");
      }
    },
  });

  // What each answer to Med's requests changes, live or read again.
  const answered = (
    method: string,
    params: Json | undefined,
    result: Json | undefined,
    error?: RpcError,
  ) => {
    if (method === UPDATE_EFFORT) return effortAnswered(params, result, error);
    if (method === "turn/start") {
      if (params !== startingTurn || store.get().status !== "working") return;
      startingTurn = undefined;
      if (error) {
        if (params?.sandboxPolicy && params.approvalPolicy && chosen.mode !== "full-access")
          modeChanged = true;
        fail(error);
        store.set({ status: "idle", ...clearTurn() });
      } else if (!turnId && result?.turn?.id) {
        turnId = String(result.turn.id);
        if (waitingForTurn) store.set({ status: "working" });
      }
      return;
    }
    if (error) return;
    if (method === "thread/start" || method === "thread/resume") {
      const id = String(result?.thread?.id ?? "");
      if (id && !session.id) {
        (session as { id: string }).id = id;
        store.set({ sessionId: id });
      }
      loaded = true;
      defaults = { model: result?.model, effort: result?.reasoningEffort };
      modeChanged = chosen.mode !== "default";
      ownPolicy =
        typeof result?.approvalPolicy === "string" && record(result.sandbox)
          ? { approvalPolicy: result.approvalPolicy, sandboxPolicy: result.sandbox }
          : undefined;
      if (
        typeof result?.model === "string" &&
        chosen.model === "default" &&
        method === "thread/resume"
      )
        chosen.model = result.model;
      if (store.get().status === "starting") store.set({ status: "idle" });
      store.set({ settings: settings() });
    } else if (method === "model/list") {
      const offered = modelsOf(result);
      if (offered.length) {
        models = offered;
        store.set({ settings: settings() });
      }
    } else if (method === "skills/list") {
      const { commands, paths } = skillsOf(result);
      skillState.known = new Set(commands.map((command) => command.name));
      skillState.paths = paths;
      store.set({
        commands: [...commands, { ...COMPACT_COMMAND, kind: "builtin" }],
      });
    }
  };
  const call = <T = Json>(method: string, params: Json) =>
    rpc.request<T>(method, params, (result, error) =>
      answered(method, params, record(result), error),
    );

  // A host that attaches reads the holder's log: Med's requests that wait
  // for answers, and Codex's that wait for the user.
  const sent = new Map<number, { method: string; params: Json }>();
  const asked = new Map<number | string, { method: string; params: unknown }>();
  let lastId = 0;
  let replayDefault = false;
  const onSent = (line: string) => {
    const message = parseRpc(line);
    if (!message) return;
    if (message.method !== undefined && typeof message.id === "number") {
      const params = record(message.params) ?? {};
      if (message.method === "turn/start") {
        // A sent turn supersedes an older checkpoint, including logs from
        // before Med recorded changes made between turns. Never infer a
        // permission choice from a wire policy.
        chosen.model = typeof params.model === "string" ? params.model : "default";
        commitModel();
        startingTurn = params;
        turnModel = params.model ?? defaults.model;
        turnEffort = params.effort ?? defaults.effort;
        if (params.sandboxPolicy && params.approvalPolicy) {
          // Older logs can replay a Full access request that predates the
          // saved restriction. Only a matching policy fulfilled that choice.
          const pending = modeChanged ? modePolicy(chosen.mode) : undefined;
          modeChanged =
            !!pending &&
            pending.sandbox !== "danger-full-access" &&
            (params.approvalPolicy !== pending.approvalPolicy ||
              params.sandboxPolicy.type !== sandboxPolicy(pending.sandbox).type);
        }
      }
      if (
        message.method === "turn/start" ||
        message.method === "turn/steer" ||
        message.method === "thread/compact/start"
      )
        store.set({
          status: "working",
          turns: store.get().turns + (message.method === "turn/steer" ? 0 : 1),
          ...(message.method === "turn/start" ? { settings: settings() } : {}),
        });
      if (message.method === UPDATE_EFFORT) {
        void expectEffort(params, replayDefault ? "default" : params.effort);
        replayDefault = false;
      }
      sent.set(message.id, { method: message.method, params });
      lastId = Math.max(lastId, message.id);
    } else if (message.method === undefined && message.id !== undefined) asked.delete(message.id);
  };
  const onReplayed = (line: string) => {
    const message = parseRpc(line);
    if (!message) return;
    if (message.method !== undefined && message.id !== undefined)
      asked.set(message.id, { method: message.method, params: message.params });
    else if (message.method !== undefined) rpc.receive(line);
    else if (typeof message.id === "number") {
      const request = sent.get(message.id);
      if (!request) return;
      sent.delete(message.id);
      answered(
        request.method,
        request.params,
        record(message.result),
        message.error
          ? new RpcError(
              message.error.message ?? "Codex returned an error.",
              message.error.code ?? 0,
            )
          : undefined,
      );
    }
  };
  const restore = (checkpoint: Json | undefined) => {
    if (!checkpoint?.state) return;
    chosen = checkpoint.chosen ?? chosen;
    models = checkpoint.models ?? models;
    defaults = checkpoint.defaults ?? defaults;
    effortDisabled = checkpoint.effortDisabled ?? false;
    // Old checkpoints lost pending mode changes. Reassert restrictions on
    // upgrade, never infer a request for Full access from missing metadata.
    const restricted = (mode?: string) =>
      mode === "read-only" || mode === "auto" || mode === "untrusted";
    if (
      checkpoint.modeChanged === undefined &&
      chosen.mode !== "read-only" &&
      restricted(wanted.mode)
    )
      chosen.mode = wanted.mode;
    modeChanged = checkpoint.modeChanged ?? restricted(chosen.mode);
    ownPolicy = checkpoint.ownPolicy ?? ownPolicy;
    if (typeof checkpoint.thread === "string" && !session.id)
      (session as { id: string }).id = checkpoint.thread;
    loaded = true;
    lastId = Math.max(lastId, Number(checkpoint.lastId) || 0);
    sent.clear();
    asked.clear();
    clearTurn();
    store.set({
      ...checkpoint.state,
      permission: undefined,
      streaming: undefined,
      settings: settings(),
    });
  };

  let errors = "";
  const events = (token: object, done: () => void): HeldEvents => ({
    entry(entry, replay) {
      if (active !== token) return;
      replaying = replay;
      try {
        if (entry.kind === "h") store.set({ halt: undefined });
        else if (entry.kind === "m" && replay) {
          const data = JSON.parse(entry.text);
          if (data.defaultEffort) replayDefault = true;
          else if (data.effortDisabled) effortDisabled = true;
          else if (data.effortExpired) cancelEffort();
          else if (typeof data.effort === "string") {
            if (typeof data.model === "string") chosen.model = data.model;
            chooseEffort(
              data.effort,
              data.notice ? { applies: "next", notice: data.notice } : undefined,
            );
          } else if (typeof data.model === "string") chooseForNextTurn("model", data.model);
          else if (typeof data.mode === "string") chooseForNextTurn("mode", data.mode);
          else restore(data.checkpoint);
        } else if (entry.kind === "o" && replay) onReplayed(entry.text);
        else if (entry.kind === "o") rpc.receive(entry.text);
        else if (entry.kind === "i" && replay) onSent(entry.text);
        else if (entry.kind === "e") errors = `${errors}${entry.text}\n`.slice(-4000);
      } catch {
        /* Not a message. */
      } finally {
        replaying = false;
      }
    },
    live() {
      if (active !== token) return done();
      rpc.resume(
        new Map(
          [...sent].map(([id, { method, params }]) => [
            id,
            (result: unknown, error?: RpcError) => answered(method, params, record(result), error),
          ]),
        ),
        asked,
        lastId,
      );
      sent.clear();
      asked.clear();
      done();
    },
    exit(exit) {
      done();
      if (active !== token) return;
      active = undefined;
      held = undefined;
      loaded = false;
      void forgetLog(options.holders, holderKey);
      rpc.close(`${agent.name} stopped.`);
      for (const entry of asking.values())
        entry.resolve(reply(entry.method, entry.params, "cancel"));
      asking.clear();
      if (stopping) return;
      const before = store.get().status;
      const cleared = clearTurn();
      // The thread stays on disk: the next prompt starts Codex again.
      const reason =
        exit.error ??
        (exit.requested
          ? undefined
          : exit.signal
            ? `Stopped by ${exit.signal}`
            : exit.code
              ? `Exited with code ${exit.code}`
              : undefined);
      const lines = lastLines(exit.errors || errors);
      store.set({
        status: session.id ? "idle" : "exited",
        ...cleared,
        permission: undefined,
        streaming: undefined,
        ...(exit.lost && before === "working"
          ? {
              halt: {
                kind: "interrupted" as const,
                detail: "The agent's process ended during the turn",
              },
            }
          : !exit.requested && (reason || before === "working")
            ? {
                halt: {
                  kind: "stopped" as const,
                  detail: reason ?? "Exited during the turn",
                  ...(lines ? { lines } : {}),
                  at: Date.now(),
                },
              }
            : {}),
      });
    },
  });

  /** Starts the app-server in a holder and opens the thread in it. */
  const launch = () => {
    const token = {};
    active = token;
    if (session.id && holderKey !== session.id) {
      holderKey = session.id;
      options.onHolder?.(holderKey);
    }
    const env = agentEnvironment(options.env?.());
    const feature = probeLiveEffort(agent, cwd, env);
    held = startHeld(
      options.holders,
      {
        sessionId: holderKey,
        kind: "codex",
        name: agent.name,
        command: agent.command,
        args: [...agent.args, "app-server"],
        cwd,
        env,
      },
      events(token, () => {}),
    );
    return (async () => {
      await call("initialize", initialize);
      rpc.notify("initialized", undefined);
      if (!models.length) await call("model/list", {}).catch(() => undefined);
      void call("skills/list", { cwds: [cwd] }).catch(() => undefined);
      // The thread opens with Codex's own policy, which "Default permissions"
      // goes back to; a chosen mode goes with the first turn. Med's
      // autocompact is the thread's model_auto_compact_token_limit.
      const effortFeature = await feature;
      effortDisabled = effortFeature === "off";
      if (effortDisabled) held?.record({ effortDisabled: true });
      const autoCompact = options.autoCompact?.();
      const config = {
        ...(autoCompact ? { model_auto_compact_token_limit: autoCompact } : {}),
        ...(effortFeature === "enable" ? { [`features.${EFFORT_FEATURE}`]: true } : {}),
      };
      startedWith = autoCompact;
      store.set({ autoCompact });
      const common = {
        cwd,
        ...(chosen.model !== "default" ? { model: chosen.model } : {}),
        ...(Object.keys(config).length ? { config } : {}),
      };
      if (session.id)
        await call("thread/resume", { threadId: session.id, excludeTurns: true, ...common });
      else await call("thread/start", { ...common, serviceName: "Med" });
    })();
  };

  let attached: Promise<void> = Promise.resolve();
  if (options.attach) {
    const token = {};
    active = token;
    attached = new Promise<void>((done) => {
      void attachHeld(options.holders, holderKey, events(token, done)).then(
        (found) => {
          if (!found) {
            active = undefined;
            done();
          } else if (active === token) {
            held = found;
            loaded = true;
          }
        },
        () => {
          active = undefined;
          done();
        },
      );
    });
  } else if (!options.thread) {
    attached = launch().catch((error: unknown) => {
      fail(error);
      stopping = true;
      held?.stop();
      store.set({ status: "exited" });
      throw error instanceof Error ? error : new Error(String(error));
    });
  }

  let waking: Promise<void> | undefined;
  /** Starts Codex for a thread that no process of Med's runs now. */
  const wake = async () => {
    await attached.catch(() => {});
    if (held && loaded) return;
    if (stopping) throw new HostError("session-stopped", "This session has stopped.", 409);
    if (session.id && (await options.elsewhere?.(session.id)))
      throw new HostError(
        "session-busy",
        `Another ${agent.name} process has this thread open, such as Codex Desktop. Close it there, then send again.`,
        409,
      );
    try {
      await launch();
    } catch (error) {
      // A thread that did not open leaves no app-server behind.
      const failed = held;
      active = undefined;
      held = undefined;
      failed?.stop();
      throw error;
    }
  };
  const ensure = () =>
    held && loaded
      ? Promise.resolve()
      : (waking ??= wake().finally(() => {
          waking = undefined;
        }));

  /** The settings that a turn carries: the model, effort, and a changed mode. */
  const turnSettings = () => {
    const policy = modeChanged ? modePolicy(chosen.mode) : undefined;
    const effort =
      chosen.effort !== "default"
        ? chosen.effort
        : chosen.resetEffort
          ? defaultEffort()
          : undefined;
    return {
      ...(chosen.model !== "default" ? { model: chosen.model } : {}),
      ...(effort ? { effort } : {}),
      ...(policy
        ? { approvalPolicy: policy.approvalPolicy, sandboxPolicy: sandboxPolicy(policy.sandbox) }
        : modeChanged && ownPolicy
          ? ownPolicy
          : {}),
    };
  };
  const startTurn = async (text: string, images: { data: string; mimeType: string }[]) => {
    store.set({
      status: "working",
      turns: store.get().turns + 1,
      error: undefined,
      halt: undefined,
    });
    commitModel();
    const settings = turnSettings();
    turnModel = settings.model ?? defaults.model;
    turnEffort = settings.effort ?? defaults.effort;
    modeChanged = false;
    startingTurn = { threadId: session.id, input: inputOf(text, images, skillState), ...settings };
    await call("turn/start", startingTurn).catch((error: unknown) => {
      throw new HostError(
        "agent-error",
        error instanceof Error ? error.message : String(error),
        502,
      );
    });
  };

  /** After a turn: whether Med compacts, past its autocompact in Settings. */
  const compactAfter = (end: { compacted?: number; asked: boolean }, completed: boolean) => {
    const at = options.autoCompact?.();
    store.set({ autoCompact: at ?? startedWith });
    if (!completed && end.compacted === undefined && !end.asked) return false;
    return compacts.ended({ at, used: store.get().context?.used, ...end });
  };
  /** Codex's compaction, which runs as a turn of its own. */
  const compactNow = async (counted = true) => {
    compactAsked = true;
    if (counted)
      store.set({
        status: "working",
        turns: store.get().turns + 1,
        error: undefined,
        halt: undefined,
      });
    else store.set({ turns: store.get().turns + 1 });
    await call("thread/compact/start", { threadId: session.id }).catch((error: unknown) => {
      compactAsked = false;
      store.set({ status: "idle", ...clearTurn() });
      throw new HostError(
        "agent-error",
        error instanceof Error ? error.message : String(error),
        502,
      );
    });
  };

  const prompt = async (text: string, images: { data: string; mimeType: string }[] = []) => {
    if (pendingEffort) await pendingEffort.done;
    if (store.get().status === "exited")
      throw new HostError("session-stopped", "This session has stopped.", 409);
    await ensure();
    if (isCompact(text) && !images.length) return compactNow();
    await startTurn(text, images);
  };

  const working = () => store.get().status === "working";
  const waitForTurn = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, TURN_WAIT_MS);
      const turn = store.get().turns;
      const unsubscribe = store.subscribe(() => {
        if (turnId || !working() || turn !== store.get().turns) done();
      });
      function done() {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });

  const changeEffort = async (value: string) => {
    const effort = value === "default" ? defaultEffort() : value;
    if (!effort && loaded)
      throw new HostError(
        "invalid-setting",
        "Codex did not report a default effort. Choose a specific effort.",
        400,
      );
    const token = active;
    const turn = store.get().turns;
    if (working() && !turnId && !effortDisabled) {
      waitingForTurn = true;
      try {
        await waitForTurn();
      } finally {
        waitingForTurn = false;
      }
    }
    const current = working() && active === token && turn === store.get().turns;
    const modelChanged = turnModel && turnModel !== selectedModel()?.id;
    if (!current || !turnId || !held || !effort || modelChanged || effortDisabled) {
      const notice = !current
        ? undefined
        : effortDisabled
          ? DISABLED_EFFORT
          : modelChanged
            ? "The selected model starts with the next turn."
            : "Codex has not started the turn yet.";
      held?.record({ effort: value, model: chosen.model, notice });
      chooseEffort(value, notice ? { applies: "next", notice } : undefined);
      return;
    }

    // The protocol only accepts a concrete level. Keep the reset choice
    // in Med's log, never in the request sent to Codex.
    if (value === "default") held.record({ defaultEffort: true });
    const params = { threadId: session.id, turnId, effort };
    const done = expectEffort(params, value);
    void call(UPDATE_EFFORT, params).catch(() => {});
    const error = await done;
    if (error) throw error;
  };

  return {
    session,
    attached,
    state: store.get,
    dormant: () => !held,
    pid: () => held?.pid(),
    subscribe: store.subscribe,
    prompt,
    async steer(text, images = []) {
      if (!working()) return prompt(text, images);
      if (!turnId) await waitForTurn();
      if (!working()) return prompt(text, images);
      if (!turnId)
        throw new HostError("agent-busy", "Codex has not started the turn yet. Try again.", 409);
      try {
        await call("turn/steer", {
          threadId: session.id,
          expectedTurnId: turnId,
          input: inputOf(text, images, skillState),
        });
      } catch (error) {
        // The turn ended meanwhile: the message starts the next one.
        if (!working()) return prompt(text, images);
        throw new HostError(
          "agent-error",
          error instanceof Error ? error.message : String(error),
          502,
        );
      }
    },
    answer(id, option, answer = {}) {
      const entry = asking.get(id);
      if (!entry) return;
      if (entry.method === "item/tool/requestUserInput" && option === "answer") {
        const given = Object.values(answer.answers ?? {}).some((value) => value.trim());
        if (!given) throw new HostError("no-answer", "Choose an answer first.", 400);
      }
      asking.delete(id);
      entry.resolve(reply(entry.method, entry.params, option, answer.answers));
      showNext();
    },
    interrupt() {
      for (const entry of asking.values())
        entry.resolve(reply(entry.method, entry.params, "cancel"));
      asking.clear();
      store.set({ permission: undefined });
      if (held && turnId)
        void call("turn/interrupt", { threadId: session.id, turnId }).catch(() => {});
    },
    async set(id, value) {
      const setting = store.get().settings.find((entry) => entry.id === id);
      if (!setting || !setting.options.some((option) => option.value === value))
        throw new HostError("invalid-setting", "The agent does not offer this choice.", 400);
      if ((id === "effort" || id === "model") && (waitingForTurn || pendingEffort))
        throw new HostError("agent-busy", "Wait for Codex to confirm the effort change.", 409);
      if (id === "effort") return changeEffort(value);
      if (id === "mode" && value === "default" && loaded && !ownPolicy)
        throw new HostError(
          "invalid-setting",
          "Codex did not report its original permissions. Choose an explicit mode.",
          409,
        );
      if (id === "model" || id === "mode") {
        held?.record({ [id]: value });
        chooseForNextTurn(id, value);
      }
    },
    async restart() {
      if (store.get().status === "exited")
        throw new HostError("session-stopped", "This session has stopped.", 409);
      await ensure();
      store.set({ halt: undefined, error: undefined });
    },
    dismiss() {
      store.set({ halt: undefined });
    },
    stop() {
      stopping = true;
      held?.stop();
      store.set({
        status: "exited",
        ...clearTurn(),
        permission: undefined,
        streaming: undefined,
        halt: undefined,
      });
    },
    release() {
      held?.stop();
    },
    detach() {
      active = undefined;
      cancelEffort(new HostError("session-stopped", "Med disconnected from Codex.", 409));
      held?.detach();
      held = undefined;
    },
  };
}
