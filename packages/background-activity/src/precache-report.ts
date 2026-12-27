import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { updateSummary, type Asset } from "./manifest.ts";

interface AssetPolicy {
  runtime: readonly RegExp[];
  excluded: readonly RegExp[];
}

/** Apply the worker's same-origin path rules to the actual output, including
 * public/ files and formats that Workbox's glob patterns do not select. */
export function assertAssetCoverage(
  paths: string[],
  entries: readonly Pick<Asset, "url">[],
  policy: AssetPolicy,
) {
  const cached = new Set(entries.map((entry) => entry.url));
  const rules = [...policy.runtime, ...policy.excluded];
  const missing = paths.filter(
    (path) =>
      !cached.has(path) &&
      !/^(?:sw\.js|sw-precache\.json)$/.test(path) &&
      !rules.some((pattern) => pattern.test("/" + path)),
  );
  if (missing.length)
    throw new Error(
      "Missing offline asset policy. Precache, cache on first use or explicitly exclude each file.\n" +
        missing.sort().join("\n"),
    );
}

/** Capture the previous local manifest before Vite clears the output. */
export function precacheReport(policy: AssetPolicy) {
  let output: string;
  let previous: Asset[] | undefined;
  return {
    plugin: {
      name: "precache-report",
      apply: "build" as const,
      configResolved({ root, build }: { root: string; build: { outDir: string } }) {
        output = resolve(root, build.outDir, "sw-precache.json");
        try {
          const data = JSON.parse(readFileSync(output, "utf8"));
          previous = Array.isArray(data) ? data : undefined;
        } catch {
          // A clean or interrupted build has no usable baseline.
          previous = undefined;
        }
      },
    },
    async transform(entries: Asset[]) {
      const files = entries.map(({ url, revision, size }) => ({
        url,
        revision,
        size,
      }));
      mkdirSync(dirname(output), { recursive: true });
      const root = dirname(output);
      const paths = readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, resolve(entry.parentPath, entry.name)).split(sep).join("/"));
      assertAssetCoverage(paths, files, policy);
      writeFileSync(output, JSON.stringify(files));
      console.log(
        `Precache: ${files.length} files. ` +
          (previous
            ? updateSummary(previous, files, "previous local build")
            : "No previous local build to compare."),
      );
      // vite-plugin-pwa adds the web manifest after transforms. Keep it
      // in the size report, but avoid scheduling its download twice.
      return {
        manifest: entries.filter((entry) => entry.url !== "manifest.webmanifest"),
      };
    },
  };
}
