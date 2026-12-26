import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { icons } from "./icons";
import type { Source } from "./snapshot";

export function SourcePicker({
  sources: available,
  selected,
  children,
}: {
  selected?: Source;
  sources: readonly Source[];
  children: ReactNode;
}) {
  const sources = selected ? [selected] : available;
  return (
    <label className="place-source">
      <span aria-hidden="true">
        {sources.slice(0, 3).map((source) => (
          <img key={source} alt="" src={icons[source]} />
        ))}
      </span>
      {sources.length > 3 && <small>+{sources.length - 3}</small>}
      <ChevronDown aria-hidden="true" size={14} />
      {children}
    </label>
  );
}
