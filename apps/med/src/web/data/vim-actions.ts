import { Vim } from "@workbench/markdown-editor";
export const actions = new WeakMap<
  object,
  {
    save: () => void;
    close: () => void;
    saveAndClose: () => void;
    definition: () => void;
    scroll: (y: "start" | "end") => void;
    comment: () => void;
    hover: () => void;
  }
>();
Vim.defineEx("write", "w", (cm) => actions.get(cm)?.save());
Vim.defineEx("quit", "q", (cm) => actions.get(cm)?.close());
Vim.defineEx("wq", undefined, (cm) => actions.get(cm)?.saveAndClose());
