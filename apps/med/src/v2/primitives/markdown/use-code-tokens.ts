import { useCallback, useSyncExternalStore } from "react";
import { codeTokens, loadCode, type CodeToken } from "@/v2/theme/code";
import { useScopeTheme } from "@/v2/theme/ThemeScope";

// Pierre's highlighter loads a language's grammar with the first code block
// of that language. After that a block's tokens are read as it is drawn, so
// code has its colours in its first frame, also while it streams.
const waiting = new Set<() => void>();
/** The languages that are loaded, each for a theme. */
const ready = new Set<string>();
let loads = 0;
/** The tokens of the code that was drawn last. */
const drawn = new Map<string, CodeToken[][] | null>();

/** Code that has no colours: plain text, and code that is too long to read at once. */
const PLAIN = /^(?:|text|txt|plain|plaintext)$/i;
const LONG = 200_000;

/**
 * The tokens of each line of a code block, in the theme around it. Undefined
 * while the language loads, and for code that has no colours: show the text.
 */
export function useCodeTokens(source: string, language: string): CodeToken[][] | undefined {
  const mode = useScopeTheme();
  const plain = PLAIN.test(language) || source.length > LONG;
  const subscribe = useCallback(
    (changed: () => void) => {
      waiting.add(changed);
      const key = `${mode}:${language}`;
      if (!plain && !ready.has(key))
        void loadCode(language, mode).then(() => {
          if (ready.has(key)) return;
          ready.add(key);
          loads++;
          for (const tell of waiting) tell();
        });
      return () => {
        waiting.delete(changed);
      };
    },
    [language, mode, plain],
  );
  useSyncExternalStore(subscribe, () => loads);
  if (plain) return undefined;
  const key = `${mode}\0${language}\0${source}`;
  let tokens = drawn.get(key);
  if (tokens === undefined) {
    tokens = codeTokens(source, language, mode);
    if (tokens === undefined) return undefined;
    if (drawn.size >= 256) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, tokens);
  }
  return tokens ?? undefined;
}
