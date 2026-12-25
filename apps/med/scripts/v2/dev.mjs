// Med v2 from source, with hot reload, on your own Med data.
//
//   node scripts/v2/dev.mjs              (bun run v2:dev)
//   options: --port 6442  --host-port 6441
//
// The host is built from `src` into its own folder when this starts; it
// reads the default state folder, so the threads, reviews and agents are the
// real ones. The pages come from `src` through Vite. Open the address that
// this prints in any browser on this computer: the dev server signs it in.
//
// One host for each state folder: stop the everyday Med first (`med stop`).
// The everyday `dist` and the checks' build (`v2:build`) stay as they are.
import { execFileSync, spawn } from "node:child_process";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option("port", "6442"));
const hostPort = Number(option("host-port", "6441"));
const app = resolve(import.meta.dirname, "../..");
// A folder of its own: `v2:build` empties the checks' folder while a host may run from it.
const dist = join(app, ".test-artifacts/v2-dev/dist");
const cli = join(dist, "cli.js");

const answers = (at) =>
  fetch(`http://127.0.0.1:${at}/`).then(
    () => true,
    () => false,
  );
for (const taken of [hostPort, port])
  if (await answers(taken)) {
    console.error(`Port ${taken} is in use. Give a free one with --port or --host-port.`);
    process.exit(1);
  }

execFileSync(
  "bun",
  [
    "run",
    "vp",
    "build",
    "--config",
    "vite.server.config.ts",
    "--outDir",
    dist,
    "--logLevel",
    "warn",
  ],
  { cwd: app, stdio: "inherit" },
);

// The agents that the host starts must not look like children of this session.
const env = { ...process.env };
delete env.CLAUDE_CODE_SESSION_ID;

const children = [];
const stop = (code) => {
  for (const child of children) child.kill("SIGTERM");
  process.exit(code);
};
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop(0));

const host = spawn("node", [cli, "serve", "--port", String(hostPort)], { env, stdio: "inherit" });
children.push(host);
host.on("exit", (code) => stop(code ?? 1));
for (let tries = 0; !(await answers(hostPort)); tries++) {
  if (tries > 100) {
    console.error("The host did not start.");
    stop(1);
  }
  await new Promise((done) => setTimeout(done, 100));
}
const launch = /https?:\/\/\S+/.exec(
  execFileSync("node", [cli, "web", "--no-open", "--port", String(hostPort)], {
    encoding: "utf8",
    env,
  }),
)[0];

const vite = spawn(
  "bun",
  ["run", "vp", "dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  {
    cwd: app,
    // The dev server signs in a page that the reader opens by its address (vite.config.ts).
    env: {
      ...env,
      MED_HOST_PORT: String(hostPort),
      MED_DEV_TOKEN: new URLSearchParams(new URL(launch).hash.slice(1)).get("token") ?? "",
    },
    stdio: "inherit",
  },
);
children.push(vite);
vite.on("exit", (code) => stop(code ?? 1));

console.log(`Med v2 from source on your Med data:`);
console.log(`  http://127.0.0.1:${port}/v2`);
