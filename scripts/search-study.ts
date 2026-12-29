/** Build two isolated static studies. No provisioned account or live data. */
import { resolve } from "node:path";

const site = resolve(process.argv[2] || ".local/search-study");
for (const [name, path] of [
  ["reader", "apps/reader"],
  ["arctic", "apps/arctic/Browser"],
] as const) {
  const outdir = resolve(site, name);
  const result = await Bun.build({
    entrypoints: [
      resolve(path, "search-study/main.tsx"),
      resolve("packages/search/src/search.worker.ts"),
    ],
    naming: "[name].[ext]",
    outdir,
    minify: true,
    target: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "Use the host app’s React",
        setup(build) {
          build.onResolve({ filter: /^react(?:\/.*)?$/ }, ({ path: id }) => ({
            path: Bun.resolveSync(id, resolve(path)),
          }));
          build.onResolve({ filter: /^@\// }, ({ path: id }) => ({
            path: Bun.resolveSync(resolve(path, "src", id.slice(2)), resolve(path)),
          }));
        },
      },
    ],
  });
  if (!result.success) throw new AggregateError(result.logs);
  await Bun.write(
    resolve(outdir, "index.html"),
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Search · ${name === "reader" ? "Reader" : "Arctic"}</title>
<link rel="stylesheet" href="./main.css"><div id="root"></div><script type="module" src="./main.js"></script></html>`,
  );
  console.log(outdir);
}
