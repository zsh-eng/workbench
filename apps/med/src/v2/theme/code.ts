// Classic Med registers its themes with Pierre in this module. v2's two
// themes are classic's Codex Dark and Codex Light, which v2's tokens copy, so
// v2's code has their syntax colours.
import { attachResolvedThemes, getSharedHighlighter } from "@pierre/diffs";
import { HIGHLIGHTER, resolveSyntaxTheme } from "@/web/pierre-theme";

/** Pierre's themes for v2's two themes. A view says which one it is in (`useScopeTheme`). */
export const CODE_THEMES = { dark: "med-codex-dark", light: "med-codex-light" } as const;
/** Pierre's highlighter, the same as classic Med's: code reads the same in both. */
export const CODE_HIGHLIGHTER = HIGHLIGHTER;

/** A run of code in one colour. */
export interface CodeToken {
  text: string;
  color?: string;
  italic?: boolean;
  bold?: boolean;
  underline?: boolean;
}

type CodeMode = keyof typeof CODE_THEMES;
type Highlighter = Awaited<ReturnType<typeof getSharedHighlighter>>;
/** A token as Pierre's highlighter gives it. */
interface RawToken {
  content: string;
  color?: string;
  fontStyle?: number;
  htmlStyle?: Record<string, string>;
}

// Pierre's highlighter, by the theme and the language that it has loaded:
// null for a language that it does not know. Code of that theme and
// language is then read at once, with no wait.
const loaded = new Map<string, Highlighter | null>();
const loading = new Map<string, Promise<void>>();
const places = (mode: CodeMode, language: string) => `${mode}:${language}`;

/**
 * Loads Pierre's highlighter for a language and one of v2's two themes. When
 * it ends, `codeTokens` can read code of that language. It never fails: a
 * language that Pierre does not know reads as plain text.
 */
export function loadCode(language: string, mode: CodeMode): Promise<void> {
  const key = places(mode, language);
  let work = loading.get(key);
  if (!work) {
    const name = CODE_THEMES[mode];
    work = Promise.all([
      getSharedHighlighter({
        themes: [],
        langs: [language as never],
        preferredHighlighter: HIGHLIGHTER,
      }),
      resolveSyntaxTheme(name),
    ]).then(
      ([highlighter, theme]) => {
        attachResolvedThemes(theme, highlighter);
        loaded.set(key, highlighter);
      },
      () => {
        loaded.set(key, null);
      },
    );
    loading.set(key, work);
  }
  return work;
}

/**
 * The tokens of each line of `source`, as classic Med's Markdown colours code
 * (`web/highlighting/highlighter.ts`): Pierre's own highlighter, so a code
 * block reads as the same code in a diff. Undefined until `loadCode` has
 * ended for the language; null for code that has no colours.
 */
export function codeTokens(
  source: string,
  language: string,
  mode: CodeMode,
): CodeToken[][] | null | undefined {
  const highlighter = loaded.get(places(mode, language));
  if (!highlighter) return highlighter;
  try {
    const { tokens } = highlighter.codeToTokens(source, {
      lang: language,
      theme: CODE_THEMES[mode],
      tokenizeMaxLineLength: 20000,
    } as never) as unknown as { tokens: RawToken[][] };
    return tokens.map((line) =>
      line.map((token) => {
        const font = token.fontStyle ?? 0;
        const color = token.htmlStyle?.color ?? token.color;
        return {
          text: token.content,
          ...(color ? { color } : {}),
          ...(font & 1 || token.htmlStyle?.["font-style"] === "italic" ? { italic: true } : {}),
          ...(font & 2 || token.htmlStyle?.["font-weight"] === "bold" ? { bold: true } : {}),
          ...(font & 4 ? { underline: true } : {}),
        };
      }),
    );
  } catch {
    return null;
  }
}
