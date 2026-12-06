import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { focusOnMount } from "@/v2/effects/focus";
import { useDocumentEvent } from "@/v2/effects/use-event";
import { Button } from "@/v2/primitives/controls";
import { font, tokens } from "@/v2/theme/tokens.stylex";

/**
 * 1:1 original Med SessionMenu: narrow floating menu with single-key shortcuts
 * (`P` Pin, `U` Unread, `R` Rename, `A` Archive, `D` Delete).
 */
export function SessionRowMenu({
  item,
  x,
  y,
  onClose,
  onPin,
  onUnread,
  onStartRename,
  onArchive,
  onDelete,
}: {
  item: SidebarItem;
  x: number;
  y: number;
  onClose: () => void;
  onPin: () => void;
  onUnread: () => void;
  onStartRename: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const entries = [
    {
      key: "P",
      label: item.pinned ? "Unpin" : "Pin",
      run: () => onPin(),
      danger: false,
      rule: false,
      closeOnRun: true,
    },
    {
      key: "U",
      label: item.unread ? "Mark as read" : "Mark as unread",
      run: () => onUnread(),
      danger: false,
      rule: false,
      closeOnRun: true,
    },
    {
      key: "R",
      label: "Rename",
      run: () => onStartRename(),
      danger: false,
      rule: false,
      closeOnRun: true,
    },
    {
      key: "A",
      label: "Archive",
      run: () => onArchive(),
      danger: false,
      rule: true,
      closeOnRun: true,
    },
    {
      key: "D",
      label: confirmDelete ? "Confirm delete" : "Delete",
      run: () => {
        if (!confirmDelete) {
          setConfirmDelete(true);
          return;
        }
        onDelete();
      },
      danger: true,
      rule: false,
      closeOnRun: confirmDelete,
    },
  ];

  // A press outside the menu closes it.
  useDocumentEvent(
    "pointerdown",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-slot="session-menu"]')) return;
      // Let clicking the same row's `...` trigger toggle the menu closed instead of double-cycling.
      if (target?.closest(`[data-menu-trigger="${CSS.escape(item.id)}"]`)) return;
      onClose();
    },
    { capture: true },
  );
  // Escape closes the menu; an entry's letter runs it.
  useDocumentEvent(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const hit = entries.find((entry) => entry.key === event.key.toUpperCase());
      if (hit) {
        event.preventDefault();
        event.stopPropagation();
        hit.run();
        if (hit.closeOnRun) onClose();
      }
    },
    { capture: true },
  );

  const left = typeof window !== "undefined" ? Math.min(x, window.innerWidth - 196) : x;
  const top = typeof window !== "undefined" ? Math.min(y, window.innerHeight - 180) : y;

  return (
    <div
      ref={focusOnMount}
      role="menu"
      tabIndex={-1}
      data-slot="session-menu"
      aria-label={`${item.title} actions`}
      {...stylex.props(styles.menu, styles.menuAt(Math.max(8, left), Math.max(8, top)))}
    >
      {entries.map((entry) => (
        <div key={entry.label}>
          {entry.rule && <div role="separator" {...stylex.props(styles.menuRule)} />}
          <Button
            variant="ghost"
            role="menuitem"
            onClick={() => {
              entry.run();
              if (entry.closeOnRun) onClose();
            }}
            xstyle={[styles.menuItem, entry.danger && styles.menuItemDanger]}
          >
            <span>{entry.label}</span>
            <kbd {...stylex.props(styles.menuKey)}>{entry.key}</kbd>
          </Button>
        </div>
      ))}
    </div>
  );
}

const styles = stylex.create({
  menu: {
    position: "fixed",
    zIndex: 80,
    minWidth: 180,
    padding: 4,
    borderRadius: 12,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
    outline: "none",
  },
  menuAt: (left: number, top: number) => ({ left, top }),
  menuRule: { height: 1, marginBlock: 4, marginInline: 6, backgroundColor: tokens.line },
  menuItem: {
    width: "100%",
    height: 28,
    paddingInline: 8,
    borderRadius: 8,
    justifyContent: "space-between",
    fontSize: 12.5,
    color: tokens.text,
  },
  menuItemDanger: { color: tokens.red },
  menuKey: { fontFamily: font.ui, fontSize: 11.5, color: tokens.faint },
});
