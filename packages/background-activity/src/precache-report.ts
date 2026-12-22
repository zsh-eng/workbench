import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { updateSummary, type Asset } from "./manifest.ts";

/** Capture the previous local manifest before Vite clears the output. */
export function precacheReport() {
  let output: string;
  let previous: Asset[] | undefined;
  return {
    plugin: {
      name: "precache-report",
      apply: "build" as const,
      configResolved({
        root,
        build,
      }: {
        root: string;
        build: { outDir: string };
      }) {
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
        manifest: entries.filter(
          (entry) => entry.url !== "manifest.webmanifest",
        ),
      };
    },
  };
}
