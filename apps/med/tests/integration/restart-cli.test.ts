import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vite-plus/test";
import { freePort, readConnection } from "../../src/host/runtime/connection";

const exec = promisify(execFile);
const cleanup: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step().catch(() => {});
});

async function waitExited(pid: number, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
      await new Promise((done) => setTimeout(done, 15));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
      throw error;
    }
  }
  return false;
}

function makeEnv(home: string, state: string) {
  return {
    ...process.env,
    HOME: home,
    MED_HOME_DIR: home,
    MED_STATE_DIR: state,
    MED_PORT: "",
    CLAUDE_CODE_SESSION_ID: "",
    CODEX_THREAD_ID: "",
    PI_SESSION_ID: "",
    MED_SESSION: "",
    MED_THREAD_KEY: "",
    MED_THREAD_SLUG: "",
    MED_THREAD_ID: "",
    MED_THREAD_REPO: "",
  };
}

it("starts when stopped and replaces the running server on the same port with med restart", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "med-restart-cli-")));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const state = join(root, "state");
  const repo = join(root, "repo");
  await mkdir(home);
  await mkdir(repo);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "init",
  );

  const port = await freePort();
  const cli = resolve("src/cli/index.ts");
  const env = makeEnv(home, state);
  const med = (...args: string[]) =>
    exec("bun", [cli, ...args, "--state-dir", state, "--port", String(port)], {
      env,
      timeout: 30_000,
    });
  cleanup.push(() => med("stop"));

  // Restart when stopped starts the server cleanly.
  const started = JSON.parse((await med("restart", "--json")).stdout) as {
    restarted: boolean;
    started?: boolean;
    origin: string;
    pid: number;
  };
  expect(started).toMatchObject({
    restarted: true,
    started: true,
    origin: `http://127.0.0.1:${port}`,
  });
  expect(started.pid).toBeGreaterThan(0);

  // Register a repo so we verify state survives restart.
  await med("add", repo);

  // Restart while running replaces the process on the same port.
  const restarted = JSON.parse((await med("restart", "--json")).stdout) as {
    restarted: boolean;
    origin: string;
    pid: number;
    previousPid: number;
  };
  expect(restarted).toMatchObject({
    restarted: true,
    origin: `http://127.0.0.1:${port}`,
    previousPid: started.pid,
  });
  expect(restarted.pid).toBeGreaterThan(0);
  expect(restarted.pid).not.toBe(started.pid);
  expect(await waitExited(started.pid)).toBe(true);

  const status = JSON.parse((await med("status", "--json")).stdout) as {
    pid: number;
    sources: { kind: string; name: string }[];
  };
  expect(status.pid).toBe(restarted.pid);
  expect(status.sources).toEqual([expect.objectContaining({ kind: "repo", name: "repo" })]);

  // Verify full host API answers right after restart (bootstrap handoff completed cleanly).
  const connection = await readConnection(state, port);
  const threads = await fetch(`${connection.origin}/api/threads`, {
    headers: { authorization: `Bearer ${connection.token}` },
  });
  expect(threads.ok).toBe(true);

  // Verify HTTP POST /api/service/restart returns instance and replaces the server on the same port.
  const beforeBuild = (await (
    await fetch(`${connection.origin}/api/build`, {
      headers: { authorization: `Bearer ${connection.token}` },
    })
  ).json()) as { instance: string; restart: boolean };
  expect(beforeBuild.restart).toBe(true);
  expect(typeof beforeBuild.instance).toBe("string");

  const restartResponse = await fetch(`${connection.origin}/api/service/restart`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${connection.token}`,
      "content-type": "application/json",
    },
    body: "{}",
  });
  expect(restartResponse.ok).toBe(true);
  const restartBody = (await restartResponse.json()) as {
    restarting: boolean;
    pid: number;
    instance: string;
  };
  expect(restartBody).toMatchObject({
    restarting: true,
    pid: restarted.pid,
    instance: beforeBuild.instance,
  });

  // Poll /api/build until the new instance answers.
  let afterBuild: { instance: string; restart: boolean } | undefined;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 40));
    try {
      const response = await fetch(`${connection.origin}/api/build`, {
        headers: { authorization: `Bearer ${connection.token}` },
        signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) continue;
      const parsed = (await response.json()) as { instance: string; restart: boolean };
      if (parsed.instance !== beforeBuild.instance) {
        afterBuild = parsed;
        break;
      }
    } catch {
      /* Server is restarting. */
    }
  }
  expect(afterBuild?.instance).toBeDefined();
  expect(afterBuild?.instance).not.toBe(beforeBuild.instance);
  expect(await waitExited(restarted.pid)).toBe(true);
}, 30_000);
