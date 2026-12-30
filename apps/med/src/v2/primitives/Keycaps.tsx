import * as stylex from "@stylexjs/stylex";
import { chordKeys, keyLabel } from "@/v2/theme/keys";
import { font, tokens } from "@/v2/theme/tokens.stylex";

/** Key labels are visual. The control supplies the name and aria-keyshortcuts. */
export function Keycaps({ chord, active }: { chord: string; active?: boolean }) {
  return (
    <span aria-hidden="true" {...stylex.props(styles.chord, active && styles.active)}>
      {chordKeys(chord).map((key) => (
        <kbd key={key} {...stylex.props(styles.cap)}>
          {keyLabel(key)}
        </kbd>
      ))}
    </span>
  );
}

const styles = stylex.create({
  chord: {
    flexShrink: 0,
    display: "inline-flex",
    gap: 2,
    color: tokens.muted,
    whiteSpace: "nowrap",
  },
  active: { color: tokens.text },
  cap: {
    display: "inline-block",
    minWidth: 17,
    boxSizing: "border-box",
    paddingInline: 4,
    textAlign: "center",
    fontFamily: font.ui,
    fontSize: 11,
    lineHeight: "17px",
    fontWeight: 500,
    fontVariantNumeric: "tabular-nums",
    borderRadius: 4,
    backgroundColor: tokens.fill,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
});
