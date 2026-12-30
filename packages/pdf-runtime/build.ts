import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

// PDF.js workers request these files by name. Give the development server
// and offline builds the same exact set, including all third-party licenses.
export function pdfAssetPaths(root: string) {
  const resources = new Map<string, string>();
  for (const dir of ["cmaps", "iccs", "standard_fonts", "wasm"]) {
    for (const file of readdirSync(join(root, dir))) {
      resources.set("pdfjs/" + dir + "/" + file, join(root, dir, file));
    }
  }
  resources.set("pdfjs/LICENSE", join(root, "LICENSE"));
  return resources;
}
export function pdfResources(root: string, extra: Record<string, string> = {}): Plugin {
  const resources = pdfAssetPaths(root);
  for (const [name, path] of Object.entries(extra)) resources.set(name, path);

  return {
    name: "offline-pdf-resources",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = resources.get(request.url?.slice(1) ?? "");
        if (!file) return next();
        response.setHeader(
          "Content-Type",
          file.endsWith(".wasm")
            ? "application/wasm"
            : file.endsWith(".js")
              ? "text/javascript"
              : "application/octet-stream",
        );
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, path] of resources) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
      }
    },
  };
}

// PDF.js imports the same parser as a normal ES module when Worker startup
// fails. Vite treats worker entries as side effects and drops that export.
export function pdfParserFallback(): Plugin {
  return {
    name: "pdf-parser-fallback",
    options(options) {
      const { input } = options;
      if (typeof input === "string" && /[/\\]pdf\.worker\.min\.ts$/.test(input)) {
        return { ...options, preserveEntrySignatures: "strict" };
      }
    },
  };
}
