import * as stylex from "@stylexjs/stylex";
import { useFormula } from "@/v2/primitives/markdown/use-formula";
import { text } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";

/** A formula that KaTeX draws. Its TeX shows until KaTeX is here, and when KaTeX cannot draw it. */
export function Formula({ tex, display = false }: { tex: string; display?: boolean }) {
  const html = useFormula(tex, display);
  if (!html)
    return (
      <code
        data-slot="formula"
        data-drawn="false"
        data-md-skip
        {...stylex.props(text.mono, styles.source, display && styles.display)}
      >
        {tex}
      </code>
    );
  return (
    <span
      data-slot="formula"
      data-drawn="true"
      data-md-skip
      {...stylex.props(display && styles.display)}
      // KaTeX's own markup, made with `trust: false` from the formula's text.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const styles = stylex.create({
  source: { fontSize: "0.867em", color: tokens.muted },
  display: { display: "block", marginBlock: 12, overflowX: "auto", textAlign: "center" },
});
