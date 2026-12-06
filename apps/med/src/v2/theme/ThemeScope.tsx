import * as stylex from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { createContext, useContext, type ComponentProps } from "react";
import { darkTheme, font, lightTheme, tokens } from "@/v2/theme/tokens.stylex";
import type { MedThemeMode } from "@/v2/theme/tokens";

const styles = stylex.create({
  scope: {
    colorScheme: tokens.colorScheme,
    fontFamily: font.ui,
    color: tokens.text,
    backgroundColor: tokens.canvas,
    WebkitFontSmoothing: "antialiased",
    // Pele draws Mermaid diagrams from these names; they follow the theme.
    "--pele-bg": tokens.panel,
    "--pele-fg": tokens.text,
    "--pele-muted": tokens.muted,
    "--pele-line": `color-mix(in srgb, ${tokens.text} 38%, ${tokens.panel})`,
    "--pele-surface": tokens.raised,
    "--pele-surface-alt": `color-mix(in srgb, ${tokens.text} 4%, ${tokens.panel})`,
    "--pele-border": `color-mix(in srgb, ${tokens.text} 18%, ${tokens.panel})`,
    "--pele-accent": tokens.accent,
    "--pele-critical": tokens.red,
    "--pele-error": tokens.red,
    "--pele-series-1": tokens.accent,
    "--pele-series-2": tokens.green,
    "--pele-series-3": tokens.warning,
    "--pele-series-4": tokens.red,
    "--pele-font": font.ui,
    "--pele-font-mono": font.mono,
    "--pele-radius": "7px",
  },
});

const ThemeModeContext = createContext<MedThemeMode>("dark");
/** The theme of the scope that a component is in, for a part that is not drawn with tokens. */
export const useScopeTheme = () => useContext(ThemeModeContext);

interface ThemeScopeProps extends Omit<ComponentProps<"div">, "className" | "style"> {
  theme: MedThemeMode;
  xstyle?: StyleXStyles;
}

/**
 * The root of a v2 surface: it sets the theme's tokens, the type, and the
 * colours that everything inside inherits. Scopes nest, so a light preview
 * can sit inside a dark page.
 */
export function ThemeScope({ theme, xstyle, ...rest }: ThemeScopeProps) {
  return (
    <ThemeModeContext value={theme}>
      <div
        data-med-theme={theme}
        {...rest}
        {...stylex.props(theme === "light" ? lightTheme : darkTheme, styles.scope, xstyle)}
      />
    </ThemeModeContext>
  );
}
