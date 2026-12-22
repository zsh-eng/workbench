// Run from the owning app after its build, before Wrangler uploads anything.
// Deployments compare with the current site even after repeated local builds.
import { resolve } from "node:path";
import { updateSummary } from "../packages/background-activity/src/manifest";

const local = await Bun.file(
  resolve(process.argv[2], "sw-precache.json"),
).json();
try {
  const config = require(resolve("wrangler.jsonc"));
  const host = config.routes[0].pattern.split("/")[0];
  const response = await fetch(`https://${host}/sw-precache.json`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  // An older app may return its HTML fallback at this URL.
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  ) {
    throw new Error("no published manifest");
  }
  const previous = await response.json();
  console.log(updateSummary(previous, local, "published release"));
} catch (error) {
  // A missing baseline is no reason to block deployment or report zero.
  console.warn("Published update size unavailable.", String(error));
}
