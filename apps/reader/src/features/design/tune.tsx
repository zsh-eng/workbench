import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import "./design.css";

/**
 * A tile opened in place to tune it. Tune moves the keyboard into the
 * panel; Done or Escape closes it and gives the keyboard back to Tune.
 */
export function useTune() {
  const [open, setOpen] = useState(false);
  const tuneRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    if (open)
      panelRef.current
        ?.querySelector<HTMLElement>("button, input, [tabindex]")
        ?.focus();
    else tuneRef.current?.focus();
  }, [open]);

  const toggle = (next: boolean) => {
    moved.current = true;
    setOpen(next);
  };
  return {
    open,
    tuneRef,
    panelRef,
    openTune: () => toggle(true),
    close: () => toggle(false),
    /** For the panel: Escape closes it. */
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      toggle(false);
    },
  };
}

const ACTION =
  "-my-3 cursor-pointer rounded-sm py-3 text-[12.5px] leading-none whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The head of an open tile: copy its values, go back to Reader's, done. */
export function TuneActions({
  values,
  onReset,
  onDone,
}: {
  /** The values as text, as Copy values puts them on the clipboard. */
  values: () => string;
  onReset: () => void;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => setCopied(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex items-center gap-[22px]">
      <button
        type="button"
        onClick={() => void copyText(values()).then(setCopied)}
        className={cn(ACTION, "text-muted-foreground hover:text-foreground")}
      >
        {/* The word keeps its width, so the others stay put. */}
        <span className="inline-grid">
          <span className="invisible col-start-1 row-start-1">Copy values</span>
          <span aria-live="polite" className="col-start-1 row-start-1">
            {copied === null ? "Copy values" : copied ? "Copied" : "Not copied"}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={onReset}
        className={cn(ACTION, "text-muted-foreground hover:text-foreground")}
      >
        Reset to Reader’s
      </button>
      <button
        type="button"
        onClick={onDone}
        className={cn(ACTION, "font-medium text-foreground")}
      >
        Done
      </button>
    </div>
  );
}

/**
 * A setting as a small ruler: ticks, a heavy tick at the value, and the
 * value in small capitals. It is a range input, so arrows, Page Up and
 * Down, Home and End step it.
 */
export function RulerSetting({
  name,
  value,
  min,
  max,
  step,
  valueText,
  onChange,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** The value as it reads, such as "± 2.5 px". */
  valueText: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="grid h-10 grid-cols-[88px_minmax(0,1fr)_76px] items-center gap-4 sm:grid-cols-[104px_minmax(0,1fr)_92px]">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {name}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        onChange={(event) => onChange(Number(event.target.value))}
        className="design-ruler h-[22px] w-full cursor-pointer appearance-none rounded-[2px] bg-transparent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      />
      <output
        htmlFor={id}
        className="text-right text-[10.5px] tracking-[0.12em] whitespace-nowrap text-muted-foreground uppercase tabular-nums"
      >
        {valueText}
      </output>
    </div>
  );
}

/** A row of a tune panel: its name at the left, a choice at the right. */
export function TuneRow({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-4">
      <span className="text-sm font-medium text-foreground">{name}</span>
      {children}
    </div>
  );
}
