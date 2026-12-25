import { Popover } from "@base-ui/react/popover";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  SunMoon,
} from "lucide-react";
import { useState } from "react";

export const palettes = [
  "Original",
  "Arctic",
  "Flexoki",
  "Pine",
  "Night",
] as const;
export type PaletteName = (typeof palettes)[number];

export const modes = ["Auto", "Light", "Dark"] as const;
export type Mode = (typeof modes)[number];

export function Themes({
  name,
  names,
  select,
  mode,
  changeMode,
}: {
  name: string;
  names: string[];
  select: (next: string) => void;
  mode: Mode;
  changeMode: (next: Mode) => void;
}) {
  const [open, setOpen] = useState(false);
  function cycle(by: number) {
    select(names[(names.indexOf(name) + by + names.length) % names.length]!);
  }
  return (
    <div className="study-presets">
      <button aria-label="Previous theme" onClick={() => cycle(-1)}>
        <ChevronLeft size={15} />
      </button>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          aria-label={"Reading theme, " + name}
          className="theme-trigger"
        >
          {name}
          <ChevronDown size={13} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            positionMethod="fixed"
            align="center"
            sideOffset={6}
            className="study-layer"
          >
            <Popover.Popup
              className="study-menu theme-menu"
              aria-label="Reading themes"
            >
              <ThemeChoices
                {...{ name, names, mode, select, changeMode }}
                close={() => setOpen(false)}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <button aria-label="Next theme" onClick={() => cycle(1)}>
        <ChevronRight size={15} />
      </button>
    </div>
  );
}

export function ThemeGrid({
  shortcuts = false,
  names,
  name,
  select,
}: {
  names: string[];
  name: string;
  shortcuts?: boolean;
  select: (title: string) => void;
}) {
  return (
    <div className="theme-grid">
      {names.map((title, index) => (
        <button
          key={title}
          aria-label={title}
          aria-pressed={name === title}
          aria-keyshortcuts={shortcuts ? String(index + 1) : undefined}
          onClick={() => {
            select(title);
          }}
        >
          <span
            className="theme-sample"
            data-edition={title}
            aria-hidden="true"
          >
            <span>Aa</span>
            <i />
            <i />
            <i />
          </span>
          <span className="theme-choice">
            <span>{title}</span>
            {name === title ? (
              <Check size={14} strokeWidth={2.4} />
            ) : (
              shortcuts && <kbd>{index + 1}</kbd>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ThemeChoices({
  name,
  names,
  mode,
  select,
  changeMode,
  close,
}: Parameters<typeof Themes>[0] & { close?: () => void }) {
  return (
    <>
      {" "}
      <ThemeGrid
        shortcuts
        names={names}
        name={name}
        select={(title) => {
          select(title);
          close?.();
        }}
      />
      <div role="group" aria-label="Page colour" className="theme-mode">
        {modes.map((m, i) => {
          const Icon = [SunMoon, Sun, Moon][i]!;
          return (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => changeMode(m)}
            >
              <Icon size={15} />
              {m}
            </button>
          );
        })}
      </div>
    </>
  );
}
