import * as stylex from "@stylexjs/stylex";
import { useCallback, useState, type ReactNode, type PointerEvent } from "react";
import { columnSize, type Column } from "@/v2/behaviors/window-column";
import { useWindowEvent } from "@/v2/effects/use-event";
import { tokens } from "@/v2/theme/tokens.stylex";
import { columnDivider } from "@/v2/theme/markers.stylex";

const key = (kind: Column) => "med:v2:column:" + kind;

function readWidths() {
  const widths: Partial<Record<Column, number>> = {};
  try {
    for (const kind of ["threads", "workspace"] as const) {
      const value = Number(sessionStorage.getItem(key(kind)));
      if (value > 0 && Number.isFinite(value)) widths[kind] = value;
    }
  } catch {
    /* The window can still resize with storage disabled. */
  }
  return widths;
}

interface Drag {
  id: number;
  start: number;
  width: number;
  kind: Column;
  next: number;
}

/** A column owns only its width. During a drag its children stay mounted
 * and React can reuse them without drawing the whole conversation again. */
export function WindowColumn({
  kind,
  full,
  hidden = false,
  xstyle,
  children,
}: {
  kind: Column;
  full: boolean;
  hidden?: boolean;
  xstyle: stylex.StyleXStyles;
  children: ReactNode;
}) {
  const left = kind === "threads";
  const [available, setAvailable] = useState(0);
  const [chosen, setChosen] = useState(readWidths);
  const [drag, setDrag] = useState<Drag>();
  const attach = useCallback((el: HTMLElement) => {
    const parent = el.parentElement!;
    const read = () => {
      if (parent.clientWidth) setAvailable(parent.clientWidth);
      if (el.dataset.slot === "v2-right-sidebar" && el.clientWidth) {
        el.closest<HTMLElement>('[data-slot="workspace-area"]')?.style.setProperty(
          "--med-pane-width",
          el.clientWidth + "px",
        );
      }
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(parent);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const enabled = available > 0 && !hidden && !full;
  if (drag && (!enabled || drag.kind !== kind)) setDrag(undefined);
  const { min, max, width } = columnSize(
    kind,
    available || 1200,
    drag?.kind === kind ? drag.next : chosen[kind],
  );
  const sign = left ? 1 : -1;
  function commit(value?: number) {
    const next = value === undefined ? undefined : columnSize(kind, available, value).width;
    setChosen({ ...chosen, [kind]: next });
    try {
      if (next === undefined) sessionStorage.removeItem(key(kind));
      else sessionStorage.setItem(key(kind), String(next));
    } catch {
      /* Keep the choice while the column is mounted. */
    }
  }
  function move(event: PointerEvent<HTMLDivElement>, finish: boolean) {
    if (!drag || event.pointerId !== drag.id) return;
    const next = drag.width + sign * (event.clientX - drag.start);
    if (!finish) {
      setDrag({ ...drag, next });
      return;
    }
    setDrag(undefined);
    if (next !== drag.width) commit(next);
  }
  useWindowEvent(
    "keydown",
    (event) => {
      if (drag && event.key === "Escape") {
        // The field under the pointer keeps focus. Don't also dismiss Find
        // or cancel a pending rename in its own Escape handler.
        event.preventDefault();
        event.stopPropagation();
        setDrag(undefined);
      }
    },
    { capture: true },
  );

  const divider = enabled && (
    <div
      role="separator"
      aria-label={left ? "Resize thread list" : "Resize right panel"}
      aria-orientation="vertical"
      aria-keyshortcuts="ArrowLeft ArrowRight Enter"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      {...stylex.props(styles.divider, left && styles.belowBar, columnDivider)}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || drag) return;
        switch (event.key) {
          case "ArrowLeft":
            commit(width - 16 * sign);
            break;
          case "ArrowRight":
            commit(width + 16 * sign);
            break;
          case "Enter":
            commit();
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
      onDoubleClick={() => commit()}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ id: event.pointerId, start: event.clientX, width, kind, next: width });
      }}
      onPointerMove={(e) => move(e, false)}
      onPointerUp={(e) => move(e, true)}
      onLostPointerCapture={(e) => {
        if (drag?.id === e.pointerId) setDrag(undefined);
      }}
    >
      <span {...stylex.props(styles.rule)} />
    </div>
  );
  return (
    <>
      {!left && divider}
      <aside
        ref={attach}
        tabIndex={left ? undefined : -1}
        aria-label={left ? undefined : "Workspace"}
        data-slot={left ? "v2-left-sidebar" : "v2-right-sidebar"}
        {...stylex.props(
          xstyle,
          !full && styles.width(width),
          !full && (left ? styles.listLimit : styles.panelLimit),
        )}
      >
        {children}
      </aside>
      {left && divider}
    </>
  );
}

const styles = stylex.create({
  // Apply the limit in the same layout as a window resize. Otherwise
  // the thread can briefly be a few pixels wide and cache enormous rows.
  listLimit: { maxWidth: "clamp(220px, calc(100% - 600px), 440px)" },
  panelLimit: { maxWidth: "max(50%, calc(100% - 320px))" },
  width: (value: number) => ({ width: value }),
  divider: {
    position: "relative",
    zIndex: 2,
    flexShrink: 0,
    width: 8,
    marginInline: -4,
    display: "flex",
    justifyContent: "center",
    cursor: "col-resize",
    touchAction: "none",
    userSelect: "none",
    outline: "none",
  },
  belowBar: { marginTop: "var(--med-top-row)" },
  rule: {
    width: 2,
    marginBlock: 5,
    borderRadius: 2,
    backgroundColor: tokens.accent,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover", columnDivider)]: 0.55,
      [stylex.when.ancestor(":active", columnDivider)]: 1,
      [stylex.when.ancestor(":focus-visible", columnDivider)]: 1,
    },
    transitionProperty: "opacity",
    transitionDuration: "100ms",
    transitionDelay: {
      default: "0ms",
      [stylex.when.ancestor(":hover", columnDivider)]: "180ms",
      [stylex.when.ancestor(":active", columnDivider)]: "0ms",
    },
  },
});
