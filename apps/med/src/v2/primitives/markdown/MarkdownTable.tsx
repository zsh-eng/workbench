import * as stylex from "@stylexjs/stylex";
import { fitTable } from "@workbench/markdown-editor/tables";
import "@workbench/markdown-editor/tables.css";
import { type ReactNode, type RefObject, useRef } from "react";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { markdownTable } from "@/v2/theme/markers.stylex";
import { tokens } from "@/v2/theme/tokens.stylex";
import { copyTableContents } from "@/web/markdown/copy";

// Only a table with more columns out of view needs a stop before Copy.
// A new font or an arriving row can resize the grid without resizing the pane.
let sizes: ResizeObserver | undefined;
function followOverflow(grid: HTMLTableElement, scroll: HTMLElement) {
  const observer = (sizes ??= new ResizeObserver((entries) => {
    const boxes = new Set(
      entries.map(({ target }) => (target.tagName === "TABLE" ? target.parentElement : target)),
    );
    for (const box of boxes) {
      if (!(box instanceof HTMLElement)) continue;
      if (box.scrollWidth > box.clientWidth) box.tabIndex = 0;
      else box.removeAttribute("tabindex");
    }
  }));
  // WebKit sometimes drops the first native scroll immediately after Tab.
  // Match the browser step and leave links and selection shortcuts alone.
  const move = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (
      event.target !== scroll ||
      scroll.tabIndex !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.defaultPrevented ||
      event.isComposing
    )
      return;
    event.preventDefault();
    scroll.scrollBy({ left: event.key === "ArrowRight" ? 40 : -40, behavior: "instant" });
  };
  scroll.addEventListener("keydown", move);
  observer.observe(scroll);
  observer.observe(grid);
  return () => {
    scroll.removeEventListener("keydown", move);
    observer.unobserve(scroll);
    observer.unobserve(grid);
  };
}

/** The same cells are the reading, selection, find and clipboard surfaces.
 * Size them before paint, only when their block changed. Container units
 * follow the pane as it resizes without a listener per table. */
export function MarkdownTable({
  children,
  page,
  wide,
  source,
}: {
  children: ReactNode;
  page: boolean;
  wide?: boolean;
  source?: string;
}) {
  const table = useRef<HTMLTableElement>(null);
  const prepare = (grid: HTMLTableElement | null) => {
    table.current = grid;
    if (!grid) return;
    const scroll = grid.parentElement!;
    const release = fitTable(grid, scroll);
    const stop = followOverflow(grid, scroll);
    return () => {
      table.current = null;
      stop();
      release?.();
    };
  };
  return (
    <div
      data-slot="markdown-table"
      {...stylex.props(styles.frame, page && styles.page, markdownTable)}
    >
      <div role="group" aria-label="Table" {...stylex.props(styles.scroll, wide && styles.answer)}>
        <table ref={prepare}>{children}</table>
      </div>
      <TableCopy table={table} source={source} />
    </div>
  );
}

function TableCopy({
  table,
  source,
}: {
  table: RefObject<HTMLTableElement | null>;
  source?: string;
}) {
  const [copied, signal] = useExpiringState<"copied" | "failed">(1400);
  const status =
    copied === "copied" ? "Table copied" : copied === "failed" ? "Couldn’t copy table" : undefined;
  return (
    <>
      <IconButton
        data-md-skip
        aria-label="Copy table"
        title={status}
        xstyle={[styles.copy, copied && styles.feedback]}
        onClick={() => {
          if (table.current)
            void copyTableContents(table.current, source).then(
              () => signal("copied"),
              () => signal("failed"),
            );
        }}
      >
        <V2Icon
          name={copied === "copied" ? "check" : copied === "failed" ? "x" : "copy"}
          size={14}
        />
      </IconButton>
      <span role="status" data-md-skip {...stylex.props(styles.srOnly)}>
        {status}
      </span>
    </>
  );
}

const styles = stylex.create({
  frame: {
    display: "flex",
    alignItems: "flex-start",
    gap: 4,
    marginBlock: 10,
    minWidth: 0,
    fontSize: "0.93em",
    lineHeight: 1.5,
    "--table-bg": tokens.canvas,
    "--table-heading": tokens.muted,
    "--table-start": "0px",
    "--table-pad-y": "0.42em",
    "--table-actions": { default: "30px", "@media (pointer: coarse)": "38px" },
  },
  page: { marginBlock: 0, marginInlineEnd: -20 },
  scroll: {
    "--natural": "calc((var(--table-width, 72) + 1) * 1em)",
    "--available": "min(var(--natural) + var(--table-actions), 100%)",
    // Grouped headers span columns. Fit these tables to their real cells
    // without assuming a full page of data or measuring layout in JS.
    "--table-container": { default: "inline-size", ":not([data-size])": "normal" },
    width: {
      default: "calc(var(--available) - var(--table-actions))",
      ":not([data-size])": "fit-content",
    },
    maxWidth: { default: "none", ":not([data-size])": "calc(100% - var(--table-actions))" },
    flexShrink: 0,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 1,
  },
  // Only a top-level answer may borrow space on either side of the
  // reading column. A table in a quote or list stays inside it.
  answer: {
    "--available":
      "min(var(--natural) + var(--table-actions), max(100%, min(1120px, 100cqi - 44px)))",
    marginInlineStart: {
      default: "min(0px, (100% - var(--available)) / 2)",
      ":not([data-size])": 0,
    },
  },
  copy: {
    flexShrink: 0,
    width: { default: 26, "@media (pointer: coarse)": 34 },
    height: { default: 30, "@media (pointer: coarse)": 34 },
    color: { default: tokens.faint, ":hover": tokens.text },
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", markdownTable)]: 1,
      [stylex.when.ancestor(":focus-within", markdownTable)]: 1,
      "@media (hover: none)": 1,
    },
  },
  feedback: { opacity: 1 },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    clipPath: "inset(50%)",
    overflow: "hidden",
    whiteSpace: "nowrap",
  },
});
