import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";

// Wait to show feedback, never to reveal the result. Updates to a running
// operation do not reset the clock.
export function Delayed({ children }: { children: ReactNode }) {
  const [show, set] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => set(true), 250);
    return () => clearTimeout(id);
  }, []);
  return show ? children : null;
}
// Keep only an inert visual copy for the 160 ms return. Reopen on the same
// element so CSS can reverse mid-flight. Keyboard dismissal is immediate.
export function useExit<T>(value: T | null, query?: string) {
  const [previous, keep] = useState<T | null>(value);
  if (value !== null && value !== previous) keep(value);
  useEffect(() => {
    if (value !== null || previous === null) return;
    const id = window.setTimeout(() => keep(null), 170);
    return () => clearTimeout(id);
  }, [previous, value]);
  if (value !== null || previous === null) return value;
  if (
    !document.documentElement.hasAttribute("data-pointer") ||
    (query && !matchMedia(query).matches)
  )
    return null;
  return previous;
}
export const commandKey = /Mac|iPad|iPhone/.test(navigator.platform) ? "⌘" : "Ctrl ";
export function IconButton({
  title,
  shortcut,
  label,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; shortcut?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-hint={title ?? label}
      data-keys={shortcut}
      className={"icon " + className}
      {...rest}
    >
      {children}
    </button>
  );
}
export function Modal({
  title,
  close,
  children,
  className = "",
  header = true,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  className?: string;
  header?: boolean;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = el.current!;
    const prev = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => {
      dialog.close();
      if (prev instanceof HTMLElement) prev.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={el}
      className={"modal " + className}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onClick={(e) => {
        if (e.target === el.current) {
          const box = el.current.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close();
        }
      }}
    >
      {header && (
        <div className="modal-head">
          <h2>{title}</h2>
          <IconButton label="Close" onClick={close}>
            <X />
          </IconButton>
        </div>
      )}
      {children}
    </dialog>
  );
}
export function Menu({
  label,
  children,
  trigger,
  className = "",
  align = "right",
  keepOpen = false,
  inScroller = false,
}: {
  label: string;
  children: ReactNode;
  trigger: ReactNode;
  className?: string;
  align?: "left" | "right";
  keepOpen?: boolean;
  inScroller?: boolean;
}) {
  const [open, set] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) set(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        set(false);
        button.current?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const buttons = Array.from(
          options.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
        );
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[
          current < 0
            ? e.key === "ArrowUp"
              ? buttons.length - 1
              : 0
            : (current + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length
        ]?.focus();
      }
    }
    const panel = options.current!;
    // A menu inside a scrollable note must clear the scrollport without
    // detaching from its trigger for focus handling and keyboard navigation.
    if (inScroller) panel.showPopover?.();
    const trigger = button.current!.getBoundingClientRect();
    const above =
      trigger.bottom + panel.offsetHeight + 13 > innerHeight &&
      trigger.top > innerHeight - trigger.bottom;
    panel.dataset.side = above ? "above" : "below";
    const space = above ? trigger.top : innerHeight - trigger.bottom;
    panel.style.maxHeight = Math.max(44, space - 13) + "px";
    const width = panel.offsetWidth;
    const left = align === "right" ? trigger.right - width : trigger.left;
    const clipped = Math.max(8, Math.min(left, innerWidth - width - 8));
    if (inScroller) {
      panel.style.left = clipped + "px";
      panel.style.top = (above ? trigger.top - panel.offsetHeight - 5 : trigger.bottom + 5) + "px";
    } else {
      panel.style.translate = clipped - left + "px";
    }
    panel.style.transformOrigin =
      trigger.left + trigger.width / 2 - clipped + "px " + (above ? "bottom" : "top");
    const dismiss = () => set(false);
    const scroll = (e: Event) => {
      if (e.target instanceof Element && e.target.contains(button.current)) dismiss();
    };
    window.addEventListener("resize", dismiss);
    document.addEventListener("scroll", scroll, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      if (inScroller && panel.isConnected) panel.hidePopover?.();
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", scroll, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, align, inScroller]);
  return (
    <div ref={root} className={"menu " + (open ? "is-open" : "")}>
      <button
        type="button"
        ref={button}
        className={className || "icon"}
        data-hint={className ? undefined : label}
        aria-label={label}
        aria-expanded={open}
        onClick={() => set((v) => !v)}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={options}
          popover={inScroller ? "manual" : undefined}
          role={keepOpen ? "menu" : undefined}
          aria-label={keepOpen ? label : undefined}
          className={"menu-options " + align}
          onClick={(e) => {
            if (!keepOpen && (e.target as Element).closest("button")) {
              if (e.detail === 0) button.current?.focus({ preventScroll: true });
              set(false);
            }
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
export function SelectMenu<T extends string>({
  label,
  options,
  value,
  onChange,
  trigger,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  trigger?: ReactNode;
}) {
  return (
    <Menu
      label={label}
      className="quiet"
      trigger={
        trigger ?? (
          <>
            {options.find(([key]) => key === value)?.[1]}
            <ChevronDown size={14} />
          </>
        )
      }
    >
      {options.map(([key, text]) => (
        <button key={key} onClick={() => onChange(key)}>
          {text}
          {key === value && <Check className="end" />}
        </button>
      ))}
    </Menu>
  );
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, "-");
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function external(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol)) return url.href;
  } catch {
    return;
  }
}
export function usePreference<T extends string>(name: string, initial: T, values: readonly T[]) {
  const key = "papers:" + name;
  const [value, set] = useState<T>(() => {
    const saved = localStorage.getItem(key) as T;
    return values.includes(saved) ? saved : initial;
  });
  return [
    value,
    (next: T) => {
      set(next);
      localStorage.setItem(key, next);
    },
  ] as const;
}

// Both reader rails share one compact filter. Clearing keeps the insertion
// point in place, with a stable action slot when the query becomes empty.
export function FilterField({
  label,
  placeholder = label,
  value,
  change,
  enter,
}: {
  label: string;
  placeholder?: string;
  value: string;
  change: (s: string) => void;
  enter?: () => void;
}) {
  const el = useRef<HTMLInputElement>(null);
  const clear = () => {
    change("");
    el.current?.focus();
  };
  return (
    <div className="filter-field">
      <Search aria-hidden="true" />
      <input
        ref={el}
        type="search"
        value={value}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") enter?.();
          if (event.key === "Escape" && value) {
            event.preventDefault();
            event.stopPropagation();
            clear();
          }
        }}
      />
      {value && (
        <IconButton onClick={clear} label={"Clear " + label.toLowerCase()}>
          <X />
        </IconButton>
      )}
    </div>
  );
}
