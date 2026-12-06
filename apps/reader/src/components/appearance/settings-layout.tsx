import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

/**
 * Settings set out as Linear's are: rounded groups of rows, with each
 * section's heading and description outside the group, lined up with the
 * text inside it rather than with the group's edge.
 *
 * The group's padding plus its 1px border is the text inset, so headings
 * carry the same inset: `px-4` + 1px on a page. A panel's rows lie on the
 * sheet itself, ruled by hairlines, so its headings have no inset.
 */
export function SettingsSection({
  id,
  title,
  description,
  compact = false,
  className,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  /** A panel's section: a small muted heading and no description. */
  compact?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const titleId = id ? `${id}-title` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      data-settings-section={id}
      className={cn("min-w-0", className)}
    >
      {compact ? (
        <h3
          id={titleId}
          className="pb-1 text-[13px] font-medium text-muted-foreground"
        >
          {title}
        </h3>
      ) : (
        <>
          <h2
            id={titleId}
            className="px-[17px] text-[17px] font-semibold tracking-[-0.01em] text-foreground"
          >
            {title}
          </h2>
          {description && (
            <p className="mt-1 px-[17px] text-[13px] leading-[18px] text-muted-foreground">
              {description}
            </p>
          )}
        </>
      )}
      <div className={compact ? undefined : "mt-3"}>{children}</div>
    </section>
  );
}

/**
 * A group of rows divided by hairlines: rounded and tinted on a page; in a
 * panel (`compact`), the rows alone, as the sheet is already furniture.
 */
export function SettingsGroup({
  compact = false,
  className,
  children,
}: {
  compact?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "divide-y divide-foreground/[0.07]",
        !compact &&
          "rounded-2xl border border-foreground/[0.07] bg-foreground/[0.035] px-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A row: its name (and a line on what it does) at the left, a control at the right. */
export function SettingsRow({
  label,
  description,
  htmlFor,
  className,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  /** The control's id, so the name labels it. */
  htmlFor?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[3.25rem] items-center justify-between gap-4 py-2.5",
        className,
      )}
    >
      <div className="min-w-0">
        {htmlFor ? (
          <label
            htmlFor={htmlFor}
            className="cursor-pointer text-sm font-medium text-foreground"
          >
            {label}
          </label>
        ) : (
          <div className="text-sm font-medium text-foreground">{label}</div>
        )}
        {description && (
          <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children && <div className="flex shrink-0 items-center">{children}</div>}
    </div>
  );
}

/**
 * A label as wide as it is at medium weight, so a choice that takes the
 * weight does not move the ones beside it.
 */
export function SteadyLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-grid">
      <span
        aria-hidden="true"
        className="invisible col-start-1 row-start-1 font-medium"
      >
        {children}
      </span>
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  );
}

export interface InkChoice<Value extends string> {
  value: Value;
  label: string;
  icon?: ReactNode;
}

/**
 * A choice in a row, as ink alone: the chosen value in ink at medium
 * weight, the others muted. No track and no pill; it is a choice inside
 * the page, not a place.
 */
export function InkChoices<Value extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: Value;
  options: readonly InkChoice<Value>[];
  onChange: (value: Value) => void;
  disabled?: boolean;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen) onChange(chosen.value);
      }}
      className="-mr-2 flex shrink-0"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={option.label}
          className="h-9 flex-none gap-1.5 rounded-md px-2 text-[13px] font-normal text-muted-foreground tabular-nums hover:bg-transparent hover:text-foreground focus-visible:ring-2 data-[pressed]:bg-transparent data-[pressed]:font-medium data-[pressed]:text-foreground"
        >
          {option.icon}
          <SteadyLabel>{option.label}</SteadyLabel>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
