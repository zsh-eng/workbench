import * as stylex from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

// The parts of the Settings page: a section, a group of rows, a row, and the
// controls that a row holds. Classic Med's values (SettingsParts.tsx), but
// flat: the rows are hairline-separated lines on the page, not a filled card.

/** A part of the page: its title and a note, then its rows or its groups. */
export function SettingsSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.sectionHead)}>
        <h2 {...stylex.props(styles.sectionTitle)}>{title}</h2>
        {note && <p {...stylex.props(styles.sectionNote)}>{note}</p>}
      </div>
      {children}
    </section>
  );
}

/** A section's group of rows, under a small heading. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} {...stylex.props(styles.group)}>
      <h3 {...stylex.props(styles.groupTitle)}>{title}</h3>
      {children}
    </div>
  );
}

/** A setting: its label and note, and its control beside them, or under them (`block`) when the control is wide. */
export function SettingsRow({
  label,
  note,
  block = false,
  children,
}: {
  label: ReactNode;
  note?: ReactNode;
  block?: boolean;
  children?: ReactNode;
}) {
  return (
    <div {...stylex.props(styles.row, block && styles.rowBlock)}>
      <div {...stylex.props(styles.rowText)}>
        <div {...stylex.props(styles.rowLabel)}>{label}</div>
        {note && <div {...stylex.props(styles.rowNote)}>{note}</div>}
      </div>
      {children}
    </div>
  );
}

/** An on and off switch: 34 by 20, the accent when on. */
export function Switch({
  label,
  on,
  onToggle,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={onToggle}
      {...stylex.props(styles.switch, on && styles.switchOn)}
    >
      <span {...stylex.props(styles.knob, on && styles.knobOn)} />
    </button>
  );
}

/** A choice of a few words: the browser's own list, under classic's quiet trigger. */
export function Select<Value extends string>({
  label,
  value,
  choices,
  placeholder,
  onChange,
}: {
  label: string;
  value: Value | "";
  choices: readonly { value: Value; label: string }[];
  /** What the trigger says while no choice is made. */
  placeholder?: string;
  onChange: (value: Value) => void;
}) {
  return (
    <span {...stylex.props(styles.selectFrame)}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as Value)}
        {...stylex.props(styles.select)}
      >
        {value === "" && (
          <option value="" disabled>
            {placeholder ?? "Choose"}
          </option>
        )}
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
      <V2Icon name="chevron" size={12} xstyle={styles.selectChevron} />
    </span>
  );
}

/** A quiet filled button in a row, such as Remove or Make default. */
export function RowButton({
  xstyle,
  ...rest
}: Omit<ComponentProps<typeof Button>, "variant" | "pill"> & { xstyle?: StyleXStyles }) {
  return <Button variant="ghost" pill {...rest} xstyle={[styles.rowButton, xstyle]} />;
}

/** A one-line field in a row: code type, as classic's are. */
export const field = stylex.create({
  input: {
    boxSizing: "border-box",
    height: 32,
    minWidth: 0,
    paddingBlock: 0,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: tokens.line, ":focus": tokens.accentLine },
    borderRadius: "11.2px",
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.mono,
    fontSize: 12.5,
    outline: "none",
  },
  invalid: { borderColor: { default: tokens.red, ":focus": tokens.red } },
  /** A field for words, not code. */
  words: { fontFamily: font.ui, fontSize: 13 },
});

const NARROW = "@media (max-width: 520px)";

const styles = stylex.create({
  section: { marginTop: 44 },
  sectionHead: { marginBottom: 14 },
  sectionTitle: { margin: 0, fontSize: 17, fontWeight: 550, letterSpacing: "-0.012em" },
  sectionNote: { margin: 0, marginTop: 4, color: tokens.muted, fontSize: 14, lineHeight: 1.5 },
  group: { marginBottom: { default: 24, ":last-child": 0 } },
  groupTitle: { margin: 0, marginBottom: 2, color: tokens.muted, fontSize: 13, fontWeight: 500 },
  // A hairline over each row: the rows are lines of one list, with no card.
  row: {
    display: "flex",
    flexWrap: { default: "nowrap", [NARROW]: "wrap" },
    alignItems: "center",
    justifyContent: "space-between",
    rowGap: 10,
    columnGap: { default: 24, [NARROW]: 16 },
    boxSizing: "border-box",
    minHeight: 64,
    paddingBlock: 12,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  rowBlock: {
    flexDirection: "column",
    alignItems: "stretch",
    rowGap: 14,
    columnGap: 14,
    paddingBlock: 16,
  },
  rowText: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  rowLabel: { fontSize: 14, fontWeight: 500, overflowWrap: "anywhere" },
  rowNote: { color: tokens.muted, fontSize: 13, lineHeight: 1.5, overflowWrap: "anywhere" },
  switch: {
    position: "relative",
    flexShrink: 0,
    width: 34,
    height: 20,
    padding: 0,
    borderWidth: 0,
    borderRadius: 10,
    backgroundColor: tokens.lineStrong,
    cursor: "pointer",
    transitionProperty: "background-color",
    transitionDuration: "120ms",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 2,
  },
  switchOn: { backgroundColor: tokens.accent },
  knob: {
    position: "absolute",
    top: 2,
    left: 2,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#ffffff",
    boxShadow: "0 1px 2px #0003",
    transitionProperty: "transform",
    transitionDuration: "120ms",
    transitionTimingFunction: ease.out,
  },
  knobOn: { transform: "translateX(14px)" },
  selectFrame: { position: "relative", display: "inline-flex", flexShrink: 0 },
  // Classic's trigger: a quiet bordered box that ends at its words.
  select: {
    appearance: "none",
    height: 32,
    paddingBlock: 0,
    paddingInlineStart: 12,
    paddingInlineEnd: 30,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    borderRadius: "11.2px",
    backgroundColor: { default: tokens.canvas, ":hover": tokens.hover },
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  selectChevron: {
    position: "absolute",
    right: 10,
    top: "50%",
    marginTop: -6,
    color: tokens.muted,
    pointerEvents: "none",
  },
  rowButton: {
    flexShrink: 0,
    height: 30,
    paddingInline: 10,
    borderRadius: radius.pill,
    backgroundColor: { default: tokens.fill, ":hover:not(:disabled)": tokens.fillStrong },
    color: tokens.text,
    fontSize: 13,
    fontWeight: 400,
  },
});
