import * as stylex from "@stylexjs/stylex";
import { MermaidDiagram as Figure } from "@/web/components/DiagramBlock";
import { useScopeTheme } from "@/v2/theme/ThemeScope";
import { tokens, font } from "@/v2/theme/tokens.stylex";

export { HOLD_PLACE } from "@/web/components/session/thread-follow";

/** The editor and both readers use one lazily drawn figure. A preview in
 * /design can have a different palette from its surrounding window. */
export function MermaidDiagram({ source, streaming }: { source: string; streaming: boolean }) {
  const theme = useScopeTheme();
  return (
    <div data-figure-theme={theme} {...stylex.props(styles.palette)}>
      <Figure source={source} streaming={streaming} appearance={theme} />
    </div>
  );
}

const styles = stylex.create({
  palette: {
    "--med-canvas": tokens.canvas,
    "--med-text": tokens.text,
    "--med-muted": tokens.muted,
    "--med-faint": tokens.faint,
    "--med-panel": tokens.panel,
    "--med-raised": tokens.raised,
    "--med-accent": tokens.accent,
    "--med-red": tokens.red,
    "--med-green": tokens.green,
    "--med-warning": tokens.warning,
    "--med-font-ui": font.ui,
  },
});
