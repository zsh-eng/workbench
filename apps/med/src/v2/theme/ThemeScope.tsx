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
