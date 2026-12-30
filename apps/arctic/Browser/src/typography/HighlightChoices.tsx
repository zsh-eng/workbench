import { ChevronLeft } from "lucide-react";
import type { Annotation } from "../annotations";

/** The shelf's Highlights submenu, including the saved note on each quote. */
export function HighlightChoices({
  highlights,
  back,
  reveal,
  missing,
}: {
  highlights: Annotation[];
  back: () => void;
  reveal: (id: string) => void;
  missing?: (id: string) => boolean;
}) {
  return (
    <>
      <button className="decision-back" onClick={back}>
        <ChevronLeft size={16} />
        Highlights
      </button>
      <div className="decision-group">
        {highlights.map((item) => (
          <button
            className="decision-quote"
            key={item.id}
            disabled={missing?.(item.id)}
            onClick={() => reveal(item.id)}
          >
            <i data-colour={item.colour ?? "yellow"} />
            <span>
              {item.quote?.exact}
              {item.note && <small>{item.note}</small>}
              {missing?.(item.id) && <small>Arctic view only</small>}
            </span>
          </button>
        ))}
        {!highlights.length && <p>No highlights yet</p>}
      </div>
    </>
  );
}
