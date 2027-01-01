import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const xml = (value: string) =>
  value.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );

export function schedule(
  action: string,
  origin: string,
  directory: string,
  magazines = false,
) {
  const label = magazines
    ? "app.zsheng.arctic-magazines"
    : "app.zsheng.workbench-backup";
  const intervalSeconds = magazines ? 86400 : 3600;
  const command = magazines ? "arctic magazines" : "schedule";
  const prefix = magazines ? "magazines" : "sync";
  if (process.platform !== "darwin")
    throw Error("Scheduling requires macOS launchd");
  const domain = `gui/${process.getuid!()}`;
  const service = `${domain}/${label}`;
  const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
  const launchctl = (...args: string[]) =>
    Bun.spawnSync(["/bin/launchctl", ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
  const current = launchctl("print", service);
  if (action === "status")
    return {
      installed: existsSync(plist),
      loaded: current.exitCode === 0,
      plist,
      // launchctl's output includes the actual configured paths and last exit code.
      launchd: current.exitCode === 0 ? current.stdout.toString() : null,
    };
  if (action === "uninstall") {
    if (current.exitCode === 0) {
      const result = launchctl("bootout", service);
      if (result.exitCode !== 0) throw Error(result.stderr.toString().trim());
    }
    if (existsSync(plist)) unlinkSync(plist);
    return { installed: false, plist };
  }
  if (existsSync(plist) || current.exitCode === 0)
    throw Error(
      `Schedule already exists. Use ${command} status, or uninstall before replacing it.`,
    );
  mkdirSync(dirname(plist), { recursive: true });
  const logs = join(directory, "logs");
  mkdirSync(logs, { recursive: true, mode: 0o700 });
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const args = [
    process.execPath,
    cli,
    ...(magazines ? ["arctic", "magazines", "--apply"] : ["hourly"]),
    "--origin",
    origin,
    "--data-dir",
    directory,
    "--json",
  ];
  const stdout = join(logs, prefix + ".stdout.log");
  const stderr = join(logs, prefix + ".stderr.log");
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join("")}</array>
<key>WorkingDirectory</key><string>${xml(dirname(cli))}</string>
<key>RunAtLoad</key><true/>
<key>StartInterval</key><integer>${intervalSeconds}</integer>
<key>ProcessType</key><string>Background</string>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>${xml(stdout)}</string>
<key>StandardErrorPath</key><string>${xml(stderr)}</string>
</dict></plist>
`,
    { mode: 0o600, flag: "wx" },
  );
  const result = launchctl("bootstrap", domain, plist);
  if (result.exitCode !== 0)
    throw Error(
      `Could not load schedule: ${result.stderr.toString().trim()}. Remove it with ${command} uninstall before retrying.`,
    );
  return { installed: true, intervalSeconds, plist, stdout, stderr };
}

const watchLabel = "app.zsheng.workbench-watch";

/** Installs, checks, or removes the always-on macOS `wb watch` LaunchAgent. */
export function watchSchedule(
  action: string,
  origin: string,
  directory: string,
  extraArgs: string[] = [],
) {
  if (process.platform !== "darwin")
    throw Error("Scheduling requires macOS launchd");
  const domain = `gui/${process.getuid!()}`;
  const service = `${domain}/${watchLabel}`;
  const plist = join(
    homedir(),
    "Library",
    "LaunchAgents",
    `${watchLabel}.plist`,
  );
  const launchctl = (...args: string[]) =>
    Bun.spawnSync(["/bin/launchctl", ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
  const current = launchctl("print", service);
  if (action === "status")
    return {
      installed: existsSync(plist),
      loaded: current.exitCode === 0,
      plist,
      launchd: current.exitCode === 0 ? current.stdout.toString() : null,
    };
  if (action === "uninstall") {
    if (current.exitCode === 0) {
      const result = launchctl("bootout", service);
      if (result.exitCode !== 0) throw Error(result.stderr.toString().trim());
    }
    if (existsSync(plist)) unlinkSync(plist);
    return { installed: false, plist };
  }
  if (existsSync(plist) || current.exitCode === 0)
    throw Error(
      "Watch agent already exists. Use watch status, or watch uninstall before replacing it.",
    );
  mkdirSync(dirname(plist), { recursive: true });
  const logs = join(directory, "logs");
  mkdirSync(logs, { recursive: true, mode: 0o700 });
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const args = [
    process.execPath,
    cli,
    "watch",
    "--origin",
    origin,
    "--data-dir",
    directory,
    "--json",
    ...extraArgs,
  ];
  const stdout = join(logs, "watch.stdout.log");
  const stderr = join(logs, "watch.stderr.log");
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${watchLabel}</string>
<key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join("")}</array>
<key>WorkingDirectory</key><string>${xml(dirname(cli))}</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer>
<key>ProcessType</key><string>Background</string>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>${xml(stdout)}</string>
<key>StandardErrorPath</key><string>${xml(stderr)}</string>
</dict></plist>
`,
    { mode: 0o600, flag: "wx" },
  );
  const result = launchctl("bootstrap", domain, plist);
  if (result.exitCode !== 0)
    throw Error(
      `Could not load watch agent: ${result.stderr.toString().trim()}. Remove it with watch uninstall before retrying.`,
    );
  return { installed: true, keepAlive: true, plist, stdout, stderr };
}

/** `pid` and every process under it, whatever its process group. */
function processTree(pid: number) {
  const children = new Map<number, number[]>();
  const ps = Bun.spawnSync(["ps", "-axo", "pid=,ppid="]).stdout.toString();
  for (const line of ps.trim().split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number) as [
      number,
      number,
    ];
    children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const tree = (id: number): number[] => [
    id,
    ...(children.get(id) ?? []).flatMap(tree),
  ];
  return tree(pid);
}

const killAll = (pids: number[]) => {
  for (const pid of pids)
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* It has exited meanwhile. */
    }
};

/**
 * What the scheduled job runs: `sync`, then the text of saved links that have
 * none. Each step reports on its own, a failed backup doesn't stop the text,
 * and the job exits with the first failing step's code: 128 + the signal's
 * number for a step a signal ended. `cli` runs wb.
 *
 * A step that hangs must not hold the job, as launchd starts no other: at
 * `timeoutMs` it gets SIGTERM, and `graceMs` later it and every process it
 * started get SIGKILL; what it started is killed when it exits in any case.
 * Playwright starts Chromium in its own process group, so the kill follows
 * the process tree, not the group.
 */
export async function hourly(
  cli: string[],
  origin: string,
  directory: string,
  { timeoutMs = 20 * 60 * 1000, graceMs = 30 * 1000 } = {},
) {
  const step = async (...args: string[]) => {
    const name = `wb ${args.join(" ")}`;
    const child = Bun.spawn(
      [...cli, ...args, "--origin", origin, "--data-dir", directory, "--json"],
      { stdout: "inherit", stderr: "inherit" },
    );
    let kill: ReturnType<typeof setTimeout> | undefined;
    let started: number[] = [];
    const cap = setTimeout(() => {
      console.error(
        `wb hourly: ${name} ran over ${timeoutMs / 1000} s; stopping it`,
      );
      // Its children move to launchd when it exits: note them now.
      started = processTree(child.pid).slice(1);
      child.kill("SIGTERM");
      kill = setTimeout(() => {
        console.error(
          `wb hourly: ${name} didn't stop in ${graceMs / 1000} s; killing it and what it started`,
        );
        killAll(processTree(child.pid));
      }, graceMs);
    }, timeoutMs);
    const code = await child.exited;
    clearTimeout(cap);
    clearTimeout(kill);
    killAll(started);
    return code;
  };
  const codes = [
    await step("sync"),
    await step("arctic", "text", "--missing", "--unwall"),
  ];
  return codes.find(Boolean) ?? 0;
}
