import { useNavigate, useSearchParams } from "react-router-dom";
import "./journal.css";
export function JournalViews({ current }: { current: "Timeline" | "Books" | "Statistics" }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (
    <div className="jr-tabs" role="group" aria-label="Journal view">
      {(["Timeline", "Statistics", "Books"] as const).map((view) => (
        <button
          type="button"
          key={view}
          aria-pressed={view === current}
          onClick={() => {
            if (view === current) return;
            const next = new URLSearchParams();
            if (view === "Books") next.set("view", "books");
            const source = params.get("source");
            if (source) next.set("source", source);
            void navigate({
              pathname: view === "Statistics" ? "/reading-sessions" : "/journal",
              search: next.toString(),
            });
          }}
        >
          {view}
        </button>
      ))}
    </div>
  );
}
