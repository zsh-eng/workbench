import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import type { FindOptions } from "@/v2/behaviors/document-find";
import { focusAndSelectWhileMounted } from "@/v2/effects/focus";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { font, tokens } from "@/v2/theme/tokens.stylex";

const OPTIONS: readonly { id: keyof FindOptions; label: string; text: string }[] = [
  { id: "matchCase", label: "Match case", text: "Aa" },
  { id: "wholeWord", label: "Whole word", text: "ab" },
  { id: "regex", label: "Regular expression", text: ".*" },
];

/**
 * The find bar of a page: the query, how it is read, where the reader is in
 * the matches, and the steps. It floats over the page's top right corner.
 * Enter is the next match, Shift+Enter the one before, and Escape closes it.
 */
export function DocumentFind({
  focus = true,
  query,
  options,
  at,
  total,
  error,
  onQuery,
  onOptions,
  onStep,
  onClose,
}: {
  focus?: boolean;
  query: string;
  options: FindOptions;
  /** The match that the reader is on, from 0. */
  at: number;
  /** How many matches the page has. Undefined while they are counted. */
  total: number | undefined;
  /** Why the query finds nothing: it is not a regular expression. */
  error?: string;
  onQuery: (query: string) => void;
  onOptions: (options: FindOptions) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
}) {
  const none = total === 0 || total === undefined;
  return (
    // Escape closes the bar from each of its controls.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="search"
      data-slot="document-find"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || composing(event.nativeEvent)) return;
        event.stopPropagation();
        onClose();
      }}
      {...stylex.props(styles.bar)}
    >
      <V2Icon name="search" size={13} xstyle={styles.icon} />
      <input
        ref={focus ? focusAndSelectWhileMounted : undefined}
        type="text"
        value={query}
        aria-label="Find in this page"
        aria-invalid={error !== undefined}
        placeholder="Find"
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || composing(event.nativeEvent)) return;
          event.preventDefault();
          onStep(event.shiftKey ? -1 : 1);
        }}
        {...stylex.props(styles.input)}
      />
      {OPTIONS.map((option) => (
        <IconButton
          key={option.id}
          aria-label={option.label}
          aria-pressed={Boolean(options[option.id])}
          active={Boolean(options[option.id])}
          onClick={() => onOptions({ ...options, [option.id]: !options[option.id] })}
          xstyle={styles.option}
        >
          {option.text}
        </IconButton>
      ))}
      <span
        data-slot="document-find-count"
        aria-live="polite"
        {...stylex.props(styles.count, error !== undefined && styles.countError)}
      >
        {error ??
          (query === "" || total === undefined
            ? ""
            : total === 0
              ? "No matches"
              : `${at + 1} of ${total}`)}
      </span>
      <IconButton aria-label="Previous match" keys="⇧↵" disabled={none} onClick={() => onStep(-1)}>
        <V2Icon name="arrow-up" size={13} />
      </IconButton>
      <IconButton aria-label="Next match" keys="↵" disabled={none} onClick={() => onStep(1)}>
        <V2Icon name="arrow-down" size={13} />
      </IconButton>
      <IconButton aria-label="Close find" keys="Esc" onClick={onClose}>
        <V2Icon name="x" size={13} />
      </IconButton>
    </div>
  );
}

const styles = stylex.create({
  bar: {
    position: "absolute",
    top: 10,
    right: 16,
    zIndex: 3,
    display: "flex",
    alignItems: "center",
    gap: 2,
    maxWidth: "calc(100% - 32px)",
    height: 38,
    boxSizing: "border-box",
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: 11,
    backgroundColor: tokens.raised,
    boxShadow: tokens.shadowFloat,
    fontFamily: font.ui,
    fontSize: 13,
  },
  icon: { flexShrink: 0, color: tokens.faint },
  input: {
    flex: "1",
    width: 190,
    minWidth: 60,
    height: 36,
    marginLeft: 8,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    outline: "none",
    "::placeholder": { color: tokens.faint },
  },
  option: { flexShrink: 0, fontFamily: font.mono, fontSize: 11.5 },
  count: {
    flexShrink: 0,
    marginLeft: 10,
    marginRight: 6,
    color: tokens.muted,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  countError: { color: tokens.red },
});
