// Local stack, run from the workbench root. Each disposable test copy gets
// its own Chrome origin. Never add a fixture permission to dist-extension.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { api, web } from "./local-origins.ts";

export { api, web };
const build = realpathSync(new URL("../dist-extension/", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));

export async function stack(publisher, { temporary = !!publisher } = {}) {
  const config = JSON.parse(readFileSync(join(build, "manifest.json"), "utf8"));
  if (
    !config.content_scripts[0].include_globs.includes(web + "/*") ||
    !config.content_security_policy.extension_pages.includes("connect-src " + api + ";")
  )
    throw new Error("Rebuild the extension with the same local ports before starting Arctic.");
  // Never attach a fixture to an already-running user's development stack.
  for (const origin of [web, api]) {
    const probe = createServer();
    try {
      probe.listen(Number(new URL(origin).port), "localhost");
      await once(probe, "listening");
    } catch (cause) {
      throw new Error("Arctic needs a free local port at " + origin, { cause });
    } finally {
      probe.close();
    }
  }
  const scratch = temporary ? realpathSync(mkdtempSync(join(tmpdir(), "arctic-page-"))) : undefined;
  const folder = scratch ? join(scratch, "extension") : build;
  if (scratch) {
    cpSync(build, folder, { recursive: true });
  }
  if (publisher && scratch) {
    const path = join(folder, "manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.host_permissions.push(publisher);
    writeFileSync(path, JSON.stringify(manifest));
  }
  const id = createHash("sha256")
    .update(folder)
    .digest("hex")
    .slice(0, 32)
    .replace(/./g, (d) => String.fromCharCode(97 + parseInt(d, 16)));
  const env = {
    ...process.env,
    SHARED_APPS: "arctic/Browser",
    SHARED_APP_PORT: new URL(web).port,
    SHARED_API_PORT: new URL(api).port,
    SHARED_INSPECTOR_PORT: process.env.SHARED_INSPECTOR_PORT ?? "49175",
    SHARED_EXTRA_ORIGINS: "",
    ARCTIC_EXTENSION_ORIGIN: "chrome-extension://" + id,
  };
  if (scratch) env.SHARED_PERSIST_TO = join(scratch, "state");
  const child = spawn("bun", ["scripts/dev-shared.ts"], { cwd: root, env, stdio: "inherit" });
  const end = new Promise((resolve) => child.once("exit", resolve));
  const close = async () => {
    if (child.exitCode === null) child.kill("SIGINT");
    await end;
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  };
  if (!scratch) {
    console.log("Load unpacked", folder, env.ARCTIC_EXTENSION_ORIGIN);
    process.once("SIGINT", close);
    process.exitCode = await end;
    return;
  }
  try {
    for (let i = 0; i < 240 && child.exitCode === null; i++) {
      const ok = async (url) =>
        fetch(url).then(
          (r) => r.ok,
          () => false,
        );
      if (!(await ok(api + "/health")) || !(await ok(web))) {
        await delay(250);
        continue;
      }
      // A concurrent run could win the bind race. Only our disposable path
      // produces the extension ID accepted by this instance of the API.
      const check = await fetch(api + "/api/apps/arctic/me", {
        method: "OPTIONS",
        headers: { Origin: env.ARCTIC_EXTENSION_ORIGIN, "Access-Control-Request-Method": "GET" },
      });
      if (check.headers.get("Access-Control-Allow-Origin") !== env.ARCTIC_EXTENSION_ORIGIN)
        throw new Error("This API is serving a different Arctic extension.");
      return { folder, close };
    }
    throw Error("Arctic local stack did not start. Check that its ports are free.");
  } catch (error) {
    await close();
    throw error;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await stack();
