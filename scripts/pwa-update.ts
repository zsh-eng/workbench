// Run from the owning app after its build, before cf uploads anything.
// Deployments compare with the current site even after repeated local builds.
import { readBuildOutput } from "@cloudflare/build-output-utils";
import { resolve } from "node:path";
import { updateSummary } from "../packages/background-activity/src/manifest";

const { workers } = await readBuildOutput(process.cwd());
const { config, assetsDir } = workers.default;
if (!assetsDir) throw new Error("Missing Worker assets");
const local = await Bun.file(resolve(assetsDir, "sw-precache.json")).json();
const route = config.triggers?.find((trigger) => trigger.type === "fetch");
const domain = config.domains?.[0];
const host =
  (typeof domain === "string" ? domain : domain?.hostname) ?? route?.pattern.split("/")[0];
if (!host) throw new Error("Missing public Worker hostname");
try {
  const response = await fetch(`https://${host}/sw-precache.json`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  // An older app may return its HTML fallback at this URL.
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("no published manifest");
  }
  const previous = await response.json();
  console.log(updateSummary(previous, local, "published release"));
} catch (error) {
  // A missing baseline is no reason to block deployment or report zero.
  console.warn("Published update size unavailable.", String(error));
}
