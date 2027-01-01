import * as stylex from "@stylexjs/stylex";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, Ref } from "react";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { IconButton } from "@/v2/primitives/controls";
import { RenameField } from "@/v2/primitives/sidebar/fields";
import { ExternalWriter } from "./ExternalWriter";
import { StatusIndicator } from "@/v2/primitives/sidebar/StatusIndicator";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { sidebarRow } from "@/v2/theme/markers.stylex";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

/**
 * One thread in the list: its title (or the rename field), its status, and
 * the `…` trigger of its menu. While the row is dragged it is the empty slot
 * where the row will land; the same element stays in the DOM.
 */
export function SidebarRow({
  item,
  slot,
  detail,
  selected,
  editing,
  menuOpen,
  rowRef,
  renameDraft,
  onRenameDraftChange,
  onRenameCommit,
  onRenameCancel,
  onPointerDown,
  onContextMenu,
  onClick,
  onActivate,
  onMenuButton,
}: {
  item: SidebarItem;
  slot: boolean;
  detail?: string;
  selected: boolean;
  editing: boolean;
  menuOpen: boolean;
  rowRef: (node: HTMLDivElement | null) => void;
  renameDraft: string;
  onRenameDraftChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onClick: () => void;
  onActivate: () => void;
  onMenuButton: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  if (slot) {
    return (
      <div data-sidebar-row={item.id} data-slot="sidebar-slot" {...stylex.props(styles.slot)} />
    );
  }

  return (
    <div
      ref={rowRef}
      role="option"
      tabIndex={selected ? 0 : -1}
      aria-selected={selected}
      aria-keyshortcuts="Shift+F10"
      data-sidebar-row={item.id}
      data-slot="sidebar-row"
      data-selected={selected ? "true" : "false"}
      data-pinned={item.pinned ? "true" : "false"}
      {...stylex.props(
        styles.row,
        selected && styles.rowSelected,
        editing && styles.rowEditing,
        sidebarRow,
      )}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onActivate();
        }
      }}
      onClick={onClick}
    >
      {editing ? (
        <RenameField
          title={item.title}
          value={renameDraft}
          onChange={onRenameDraftChange}
          onCommit={onRenameCommit}
          onCancel={onRenameCancel}
        />
      ) : (
        <>
          {item.externalWriter && <ExternalWriter agent={item.externalWriter} />}
          <span {...stylex.props(styles.title, styles.rowTitle, text.truncate)}>{item.title}</span>

          {detail && <span {...stylex.props(styles.detail, text.truncate)}>{detail}</span>}
          <span {...stylex.props(styles.rowMeta, menuOpen && styles.rowMetaHidden)}>
            <StatusIndicator item={item} />
          </span>

          <div {...stylex.props(styles.rowActions, menuOpen && styles.rowActionsShown)}>
            <IconButton
              tabIndex={-1}
              data-slot="row-more-btn"
              data-menu-trigger={item.id}
              aria-label={`${item.title} actions`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              xstyle={styles.rowMore}
              onClick={onMenuButton}
            >
              <V2Icon name="more" size={14} />
            </IconButton>
          </div>
        </>
      )}
    </div>
  );
}

/** The dragged row's card. Its transform is set as the pointer moves. */
export function LiftedRow({
  ref,
  item,
  left,
  width,
}: {
  ref: Ref<HTMLDivElement>;
  item: SidebarItem;
  left: number;
  width: number;
}) {
  return (
    <div
      ref={ref}
      data-slot="sidebar-lifted"
      {...stylex.props(styles.lifted, styles.liftedAt(left, width))}
    >
      {item.externalWriter && <ExternalWriter agent={item.externalWriter} />}
      <span {...stylex.props(styles.title, text.truncate)}>{item.title}</span>
      <StatusIndicator item={item} />
    </div>
  );
}

const styles = stylex.create({
  row: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: 10,
    height: 32,
    paddingBlock: 1,
    paddingInline: 10,
    borderRadius: radius.row,
    cursor: "default",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: -2,
    scrollMarginTop: "max(36px, var(--med-top-row))",
    userSelect: "none",
    color: tokens.text,
    fontSize: 13,
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
    transitionProperty: "background-color",
    transitionDuration: "120ms",
    transitionTimingFunction: ease.out,
  },
  rowSelected: { backgroundColor: tokens.fillStrong },
  rowEditing: {
    backgroundColor: tokens.menu,
    boxShadow: `inset 0 0 0 1px ${tokens.lineStrong}`,
  },
  // Every title has one weight: a row shows that it is unread by its dot only.
  title: { flex: "1", minWidth: 0, fontWeight: 400 },
  detail: {
    color: tokens.muted,
    fontSize: 11,
    maxWidth: "44%",
    direction: "rtl",
    textAlign: "right",
  },
  rowTitle: { color: tokens.text },
  // The status gives its place to the row's actions while the row is hovered
  // or holds focus, and while the row's menu is open.
  rowMeta: {
    minWidth: 18,
    justifyContent: "flex-end",
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    flexShrink: 0,
    opacity: {
      default: 1,
      [stylex.when.ancestor(":hover", sidebarRow)]: 0,
      [stylex.when.ancestor(":focus-within", sidebarRow)]: 0,
    },
    transitionProperty: "opacity",
    transitionDuration: "110ms",
    transitionTimingFunction: ease.out,
  },
  rowMetaHidden: { opacity: 0 },
  rowActions: {
    position: "absolute",
    right: 4,
    top: "50%",
    transform: "translateY(-50%)",
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", sidebarRow)]: 1,
      [stylex.when.ancestor(":focus-within", sidebarRow)]: 1,
    },
    pointerEvents: {
      default: "none",
      [stylex.when.ancestor(":hover", sidebarRow)]: "auto",
      [stylex.when.ancestor(":focus-within", sidebarRow)]: "auto",
    },
    transitionProperty: "opacity",
    transitionDuration: "110ms",
    transitionTimingFunction: ease.out,
  },
  rowActionsShown: { opacity: 1, pointerEvents: "auto" },
  rowMore: {
    width: 24,
    height: 24,
    backgroundColor: tokens.hover,
    color: tokens.muted,
  },

  // The place a dragged row will land in.
  slot: {
    height: 32,
    borderRadius: radius.row,
    backgroundColor: tokens.fill,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  // The dragged row, under the pointer. Its transform is set as the pointer moves.
  lifted: {
    position: "fixed",
    top: 0,
    zIndex: 70,
    display: "flex",
    alignItems: "center",
    gap: 10,
    height: 32,
    paddingBlock: 1,
    paddingInline: 10,
    borderRadius: radius.row,
    backgroundColor: tokens.menu,
    boxShadow: `0 0 0 1px ${tokens.lineStrong}, 0 10px 24px -8px rgb(0 0 0 / 0.32)`,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    pointerEvents: "none",
    willChange: "transform",
  },
  liftedAt: (left: number, width: number) => ({ left, width }),
});
