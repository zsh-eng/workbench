import type { CompletionSource } from "@codemirror/autocomplete";
import type { EditorState, Extension } from "@codemirror/state";
import { blockPreview } from "./rich/blocks";
import { inlinePreview } from "./rich/inline";
import { navigation } from "./rich/links";
import { previewTheme } from "./rich/theme";

export { completionMenu } from "./rich/links";

type Syntax = "wiki" | "markdown";

export type LiveApi = {
  completions?: CompletionSource[];
  /** Host-owned metadata must stay literal, including when editing its source. */
  proseStart?: (state: EditorState) => number;
  diagram?: (body: HTMLElement, code: string, signal: AbortSignal) => void;
  preview?: (source: HTMLImageElement, blob: Blob, name: string) => void;
  imageFrame?: (target: string, syntax: Syntax) => { width: number; height: number } | undefined;
  embed: (
    target: string,
    syntax: Syntax,
  ) => Promise<
    | { name: string; digest: string; type: string; load: () => Promise<Blob> }
    | { name: string; text: string }
    | undefined
  >;
  follow: (target: string, syntax: Syntax, split: boolean) => void;
  search: (query: string) => Promise<{ name: string; path: string }[]>;
  invalidate?: (listener: () => void) => () => void;
};

/** Rich presentation is a view over the Markdown document. Only explicit
 * commands, such as toggling a checkbox, write to the editor state. */
export function livePreview(api: LiveApi, passive = false): Extension {
  const blocks = blockPreview(api);
  return [
    blocks.extension,
    inlinePreview(api, blocks.field),
    passive ? [] : navigation(api),
    previewTheme,
  ];
}
