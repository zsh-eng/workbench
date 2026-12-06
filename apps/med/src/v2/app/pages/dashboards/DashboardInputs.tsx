import * as stylex from "@stylexjs/stylex";
import { useId, useState, type KeyboardEvent } from "react";
import type { DashboardInput } from "@/shared/dashboards";
import { V2Icon } from "@/v2/theme/icons";
import { font, tokens } from "@/v2/theme/tokens.stylex";

/**
 * One input of a dashboard, its name inside its control before its value, as
 * Grafana's variables have: one row of controls, no row of labels above it.
 * A choice is the browser's own list; a text input takes a value on Enter
 * or when it loses focus, and Escape puts its value back.
 */
export function DashboardInputField({
  input,
  value,
  onChange,
}: {
  input: DashboardInput;
  value: string;
  onChange: (value: string) => void;
}) {
  const options = input.options ?? [];
  // A choice whose options could not be read is a field, so that it still
  // takes a value; the page's problems say why.
  if (input.type === "choice" && options.length)
    return (
      <label data-dashboard-input={input.name} {...stylex.props(styles.field, styles.choice)}>
        <span {...stylex.props(styles.name)}>{input.label}</span>
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          {...stylex.props(styles.select)}
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {input.labels?.[option] ?? option}
            </option>
          ))}
        </select>
        <V2Icon name="chevron" size={12} xstyle={styles.chevron} />
      </label>
    );
  return <TextField input={input} value={value} onChange={onChange} />;
}

function TextField({
  input,
  value,
  onChange,
}: {
  input: DashboardInput;
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  // A value from elsewhere, as Back gives, replaces the draft.
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const valid = !input.pattern || new RegExp(`^(?:${input.pattern})$`).test(draft);
  const options = input.options ?? [];
  const suggestions = useId();
  const commit = () => {
    if (draft !== value && valid) onChange(draft);
  };
  return (
    <label
      data-dashboard-input={input.name}
      {...stylex.props(styles.field, !valid && styles.invalid)}
    >
      <span {...stylex.props(styles.name)}>{input.label}</span>
      <input
        type="text"
        value={draft}
        spellCheck={false}
        aria-invalid={!valid || undefined}
        // A text input's options are suggestions: any value it matches goes.
        list={options.length ? suggestions : undefined}
        size={Math.max(6, Math.min(28, draft.length + 1))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") setDraft(value);
        }}
        {...stylex.props(styles.text)}
      />
      {options.length > 0 && (
        <datalist id={suggestions}>
          {options.map((option) => (
            <option key={option} value={option}>
              {input.labels?.[option] ?? option}
            </option>
          ))}
        </datalist>
      )}
    </label>
  );
}

// Classic's input row (DashboardsPage.tsx): 32px boxes, the name quieter
// than the value, which reads first.
const styles = stylex.create({
  field: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    boxSizing: "border-box",
    height: 32,
    paddingInline: 12,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: tokens.line,
      ":hover": tokens.lineStrong,
      ":focus-within": tokens.accentLine,
    },
    borderRadius: "11.2px",
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    cursor: "text",
  },
  choice: { paddingInlineEnd: 0, cursor: "pointer" },
  invalid: {
    borderColor: { default: tokens.red, ":hover": tokens.red, ":focus-within": tokens.red },
  },
  name: { color: tokens.faint, fontSize: 12.5 },
  // The list fills the box to its end, so a press anywhere on it opens it.
  select: {
    appearance: "none",
    height: "100%",
    paddingBlock: 0,
    paddingInlineStart: 0,
    paddingInlineEnd: 30,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    outline: "none",
  },
  chevron: {
    position: "absolute",
    right: 10,
    top: "50%",
    marginTop: -6,
    color: tokens.muted,
    pointerEvents: "none",
  },
  text: {
    minWidth: 0,
    padding: 0,
    borderWidth: 0,
    outline: "none",
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.mono,
    fontSize: 12.5,
  },
});
