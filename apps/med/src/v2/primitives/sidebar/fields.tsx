import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import { focusAndSelectOnMount, focusOnMount } from "@/v2/effects/focus";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { font, tokens } from "@/v2/theme/tokens.stylex";

/** The filter bar at the top of the list. */
export function SidebarFilter({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (query: string) => void;
  onClose: () => void;
}) {
  return (
    <div {...stylex.props(styles.filter)}>
      <V2Icon name="search" size={13} xstyle={styles.filterIcon} />
      <input
        ref={focusOnMount}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Filter…"
        aria-label="Filter threads"
        {...stylex.props(styles.field, styles.filterField)}
      />
      <IconButton aria-label="Close filter" xstyle={styles.filterClose} onClick={onClose}>
        <V2Icon name="x" size={12} />
      </IconButton>
    </div>
  );
}

/** The field that holds a row's title while it is renamed. */
export function RenameField({
  title,
  value,
  onChange,
  onCommit,
  onCancel,
}: {
  title: string;
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  return (
    <input
      ref={focusAndSelectOnMount}
      type="text"
      maxLength={120}
      aria-label={`Rename ${title}`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onCommit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (composing(event.nativeEvent)) return;
        if (event.key === "Enter") onCommit();
        if (event.key === "Escape") onCancel();
      }}
      {...stylex.props(styles.field, styles.renameField)}
    />
  );
}

const styles = stylex.create({
  filter: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingTop: 4,
    paddingRight: 6,
    paddingBottom: 6,
    paddingLeft: 10,
  },
  filterIcon: { color: tokens.faint },
  // A text field with no frame: the filter, and a row's title while it is renamed.
  field: {
    flex: "1",
    minWidth: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    outline: "none",
  },
  filterField: { fontSize: 12.5 },
  renameField: { fontSize: 13 },
  filterClose: { width: 22, height: 22 },
});
