import * as stylex from "@stylexjs/stylex";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

interface SegmentedProps<Value extends string> {
  /** The group's name for a screen reader, such as "Range". */
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}

/**
 * A row of choices in one ring, the chosen one raised: classic Med's range
 * control on the Usage page. Each choice is a toggle button.
 */
export function Segmented<Value extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedProps<Value>) {
  return (
    <div role="group" aria-label={label} {...stylex.props(styles.group)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          {...stylex.props(styles.choice, option.value === value && styles.chosen)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const NARROW = "@media (max-width: 640px)";

// Classic Med's values at Codex's 1.4 rounding: an 8px ring, 6px choices.
const styles = stylex.create({
  group: {
    display: "flex",
    maxWidth: "100%",
    padding: 2,
    gap: 2,
    overflowX: "auto",
    borderRadius: "11.2px",
    backgroundColor: tokens.fill,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  choice: {
    display: "inline-flex",
    alignItems: "center",
    height: 26,
    paddingBlock: 0,
    paddingInline: { default: 11, [NARROW]: 8 },
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: font.ui,
    fontSize: 13,
    fontWeight: 450,
    whiteSpace: "nowrap",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    transitionProperty: "color, background-color",
    transitionDuration: "140ms",
    transitionTimingFunction: ease.out,
  },
  chosen: {
    color: { default: tokens.text, ":hover": tokens.text },
    backgroundColor: tokens.raised,
    boxShadow: `0 0 0 1px ${tokens.lineStrong}, 0 1px 2px #0000001f`,
  },
});
