import type { Plugin } from "vite";

// Check the emitted graph, including shared chunks and re-exports. Checking
// the source for import() alone misses an eager import via another module.
const optional = [
  /\/src\/guides\//,
  /\/node_modules\/(?:loro-crdt|yaml|fflate|katex|pele|pdfjs-dist|workbox-window)\//,
  /\/src\/vault\/(?:store|web-engine|hosted(?:-auth)?)\.ts$/,
  /\/src\/(?:editor\/(?:formatter|PropertyPreview|Properties|frontmatter)|shell\/Pdf|journal\/(?:Journal|Standalone|store|Files|vault|projection))\.tsx?$/,
];

export function pluginBoundaries(desktop = false, fixtures = false): Plugin {
  return {
    name: "damai-plugin-boundaries",
    apply: "build",
    generateBundle(_, bundle) {
      // Native packagers reject this marker even if someone overrides their
      // source directory to point at a browser test build.
      if (fixtures)
        this.emitFile({
          type: "asset",
          fileName: "fixtures-only.txt",
          source: "Test fixtures only.",
        });
      const seen = new Set<string>();
      function visit(file: string) {
        if (seen.has(file)) return;
        seen.add(file);
        const chunk = bundle[file];
        if (chunk?.type !== "chunk") return;
        for (const path of chunk.moduleIds) {
          const id = path.replaceAll("\\", "/");
          if (optional.some((test) => test.test(id)))
            throw Error("Optional plugin reached the Markdown startup path in " + file + ": " + id);
        }
        for (const dep of chunk.imports) visit(dep);
      }
      let folder = false;
      for (const chunk of Object.values(bundle)) {
        if (
          desktop &&
          chunk.fileName.endsWith(".wasm") &&
          !/^(pdfjs\/wasm\/|assets\/oxfmt-)/.test(chunk.fileName)
        )
          throw Error("Unexpected desktop Wasm module");
        if (chunk.type !== "chunk") continue;
        if (
          !fixtures &&
          chunk.moduleIds.some((id) =>
            /\/src\/vault\/(sample|history-sample|history-examples)\.ts$/.test(
              id.replaceAll("\\", "/"),
            ),
          )
        )
          throw Error("Demo notes reached the release build in " + chunk.fileName);
        if (desktop) {
          if (
            chunk.moduleIds.some((id) =>
              /\/node_modules\/(idb|loro-crdt|workbox-window)\/|\/vault\/(browser-folder|web-engine|store|hosted)\.ts$|\/journal\/(Journal|Standalone|store)\.tsx?$/.test(
                id.replaceAll("\\", "/"),
              ),
            )
          )
            throw Error("Browser storage reached the desktop bundle in " + chunk.fileName);
        }
        if (chunk.isEntry) visit(chunk.fileName);
        if (
          chunk.moduleIds.some((id) => id.replaceAll("\\", "/").endsWith("/src/vault/folder.ts"))
        ) {
          if (!chunk.isDynamicEntry) throw Error("Folder provider must remain a lazy entry.");
          folder = true;
          visit(chunk.fileName);
        }
      }
      if (!folder) throw Error("Missing folder provider.");
    },
  };
}
