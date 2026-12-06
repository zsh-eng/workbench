// Med v2 on the demo world, for a look by hand. It stays up until Ctrl-C.
//
//   node scripts/v2/serve.mjs            (bun run v2:serve)
//   options: --port 6440  --dist <dir with cli.js and web/>
//
// Build first (`bun run v2:build`). The host has the world's fake agents
// only, its own state folder, and its own port: the everyday service and
// its `dist` stay as they are. The world is removed when the host stops.
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startHost } from "../explorations/stage.mjs";
import { buildWorld } from "../explorations/world.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option("port", "6440"));
const dist = resolve(option("dist", join(import.meta.dirname, "../../.test-artifacts/v2/dist")));
const root = join(tmpdir(), `med-v2-world-${process.pid}`);
// Every way out removes the world, also the interrupt that stops the host.
process.on("exit", () => rmSync(root, { recursive: true, force: true }));

const started = {};
try {
  const world = await buildWorld(root);
  const { host, launch } = await startHost({ world, port, cli: join(dist, "cli.js") }, started);
  const origin = new URL(launch).origin;
  console.log(`Med v2 on the demo world. Open the first address once; it signs the browser in.`);
  console.log(`  ${launch}`);
  console.log(`  ${origin}/v2`);
  console.log(`  ${origin}/design`);
  host.on("exit", (code) => process.exit(code ?? 0));
} catch (error) {
  started.host?.kill("SIGTERM");
  console.error(error.message);
  process.exit(1);
}
