import { X } from "lucide-react";
import "./find-field.css";

export function FindControls({
  filled,
  sensitive,
  clear,
  toggle,
}: {
  filled: boolean;
  sensitive: boolean;
  clear: () => void;
  toggle: () => void;
}) {
  return (
    <>
      {filled && (
        <button
          className="find-clear"
          data-press="compact"
          type="button"
          aria-label="Clear search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clear}
        >
          <span>
            <X size={11} strokeWidth={2.4} />
          </span>
        </button>
      )}
      <button
        type="button"
        aria-label="Match case"
        aria-pressed={sensitive}
        className="find-case"
        title="Match case"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
      >
        Aa
      </button>
    </>
  );
}
