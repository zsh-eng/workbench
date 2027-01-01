import { Menu } from "@base-ui/react/menu";
import { useLiftMenu, type LiftMenuItem } from "@workbench/elements/lift-menu";
import { useState, type ComponentProps } from "react";

// Long press and the desktop context menu share the same commands.
// Mount a desktop popup only for the article that requested it.
export function ShelfLink({
  label,
  items,
  className = "shelf-link",
  ...button
}: ComponentProps<"button"> & { label: string; items: () => LiftMenuItem[] }) {
  const lift = useLiftMenu({ label, items, plate: true });
  const [anchor, show] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        {...button}
        ref={lift}
        className={className}
        onContextMenu={(event) => {
          event.preventDefault();
          if (!document.querySelector("[data-lift-menu]"))
            show(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (
            event.key === "ContextMenu" ||
            (event.shiftKey && event.key === "F10")
          ) {
            event.preventDefault();
            show(event.currentTarget);
          } else button.onKeyDown?.(event);
        }}
      />
      {anchor && (
        <Menu.Root
          defaultOpen
          modal={false}
          onOpenChange={(open) => {
            if (!open) show(null);
          }}
        >
          <Menu.Portal>
            <Menu.Positioner
              className="popup-layer"
              anchor={anchor}
              align="start"
              sideOffset={4}
            >
              <Menu.Popup
                className="menu shelf-context"
                aria-label={label}
                finalFocus={() => anchor}
              >
                {items().map((item, index) =>
                  item.type === "separator" ? (
                    <Menu.Separator className="menu-separator" key={index} />
                  ) : (
                    <Menu.Item
                      key={item.label}
                      className={
                        item.destructive ? "menu-item danger" : "menu-item"
                      }
                      onClick={item.onSelect}
                    >
                      {item.icon && <item.icon />}
                      {item.label}
                    </Menu.Item>
                  ),
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
    </>
  );
}
