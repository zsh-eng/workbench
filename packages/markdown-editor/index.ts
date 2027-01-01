import type { Extension } from "@codemirror/state";
import { drawSelection } from "@codemirror/view";
import { cursor } from "./cursor";

export { getCM, Vim, type CodeMirror } from "@replit/codemirror-vim";
export { cursor, vimEditing, watchVim, yanked } from "./cursor";
export { cancelVimSearch, rememberVimSearch, vimSearchPreview } from "./vim-search";

// Use one caret layer configuration in every desktop editor. On touch
// screens the system handles selection, magnification and cursor dragging.
export const editorSelection: Extension = [drawSelection({ cursorBlinkRate: 1100 }), cursor];
