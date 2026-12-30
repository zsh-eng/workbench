import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["index.ts", "language.ts", "selection.ts", "reconcile.ts", "syntax.ts", "tables.ts"],
    format: ["esm"],
    fixedExtension: false,
    clean: true,
    dts: true,
    target: false,
    // CodeMirror state and view must resolve to the host instance. The
    // patched Vim command parser must travel with the editor instead.
    deps: {
      alwaysBundle: [/^@replit\//],
      onlyBundle: [/^@replit\//],
      neverBundle: [/^@codemirror\//, /^@lezer\//],
    },
  },
});
