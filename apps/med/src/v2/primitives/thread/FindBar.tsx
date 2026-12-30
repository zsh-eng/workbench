import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import type { Dispatch } from "react";
import type { ScrollAnchorAction, ThreadMatch } from "@/v2/behaviors/scroll-anchor";
import { focusAndSelectWhileMounted } from "@/v2/effects/focus";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, tokens } from "@/v2/theme/tokens.stylex";

/** Backward-first Find bar (only shown when invoked via Cmd+F). */
export function FindBar({
  query,
  activeMatchIndex,
  matches,
  onQuery,
  dispatch,
}: {
  query: string;
  activeMatchIndex: number;
  matches: readonly ThreadMatch[];
  onQuery: (query: string) => void;
  dispatch: Dispatch<ScrollAnchorAction>;
}) {
  return (
    <div data-slot="thread-find-bar" {...stylex.props(styles.findBar)}>
      <V2Icon name="search" size={13} xstyle={styles.findIcon} />
      <input
        ref={focusAndSelectWhileMounted}
        type="text"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (composing(event.nativeEvent)) return;
          if (event.key === "Escape") {
            event.preventDefault();
            dispatch({ type: "close-find" });
          }
          if (event.key === "Enter") {
            dispatch({
              type: "step-match",
              direction: event.shiftKey ? "newer" : "older",
              matches,
            });
          }
        }}
        aria-label="Find from newest"
        placeholder="Find from newest…"
        {...stylex.props(styles.findInput)}
      />
      <span {...stylex.props(text.mono, styles.findCount)}>
        {matches.length === 0 ? "0" : `${activeMatchIndex + 1}/${matches.length}`}
      </span>
      <IconButton
        aria-label="Older match"
        keys="Enter"
        onClick={() => dispatch({ type: "step-match", direction: "older", matches })}
      >
        <V2Icon name="arrow-up" size={13} />
      </IconButton>
      <IconButton
        aria-label="Newer match"
        keys="Shift+Enter"
        onClick={() => dispatch({ type: "step-match", direction: "newer", matches })}
      >
        <V2Icon name="arrow-down" size={13} />
      </IconButton>
      <IconButton
        aria-label="Close find"
        keys="Escape"
        onClick={() => dispatch({ type: "close-find" })}
      >
        <V2Icon name="x" size={13} />
      </IconButton>
    </div>
  );
}

const styles = stylex.create({
  findBar: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 6,
    paddingInline: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    backgroundColor: tokens.panel,
  },
  findIcon: { color: tokens.faint },
  findInput: {
    minWidth: 0,
    flex: "1",
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    outline: "none",
  },
  findCount: { fontSize: 11, color: tokens.faint },
});
