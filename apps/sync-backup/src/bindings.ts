import { registry } from "@zsh-eng/local-sync/workbench";

// The mirror copies opaque records. Only Arctic and Spaced commands
// interpret them, so pin the formats those commands understand.
export const wb = {
  reader: registry.bind("@reader/library", { files: true }),
  spaced: registry.bind("@spaced/cards", {
    files: true,
    schemas: { operations: 1, reviewLogOperations: 1 },
  }),
  links: registry.bind("@arctic/library", { schemas: { records: 1 } }),
  content: registry.bind("@arctic/content", {
    files: true,
    schemas: { records: 1 },
  }),
  annotations: registry.bind("@arctic/annotations"),
  reading: registry.bind("@arctic/reading"),
};

const mirror = Object.values(wb);
export const NAMESPACES: readonly string[] = mirror.map(
  (binding) => binding.namespace,
);
export const FILE_NAMESPACES: readonly string[] = mirror
  .filter((binding) => binding.files)
  .map((binding) => binding.namespace);
