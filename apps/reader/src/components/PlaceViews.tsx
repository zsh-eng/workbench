import { PrinterMark } from "@/components/PrinterMark";
import type { ComponentProps } from "react";
import "./place-views.css";

type Choice<T extends string> = {
  value: T;
  label: string;
  mark: ComponentProps<typeof PrinterMark>["mark"];
};

/** The three views within Highlights or Journal. Only the marker moves. */
export function PlaceViews<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: readonly [Choice<T>, Choice<T>, Choice<T>];
  value: T;
  onChange: (next: T) => void;
}) {
  const index = choices.findIndex((choice) => choice.value === value);
  return (
    <div role="group" aria-label={label} className="place-views">
      <span aria-hidden="true" style={{ transform: `translateX(${index * 100}%)` }} />
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          aria-pressed={choice.value === value}
          onClick={() => onChange(choice.value)}
        >
          <PrinterMark mark={choice.mark} selected={choice.value === value} />
          {choice.label}
        </button>
      ))}
    </div>
  );
}
