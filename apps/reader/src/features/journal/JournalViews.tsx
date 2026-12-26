import { useNavigate } from "react-router-dom";
import "./journal.css";
export function JournalViews({
  current,
}: {
  current: "Timeline" | "Books" | "Statistics";
}) {
  const navigate = useNavigate();
  return (
    <div className="jr-tabs" role="group" aria-label="Journal view">
      {(["Timeline", "Statistics", "Books"] as const).map((view) => (
        <button
          type="button"
          key={view}
          aria-pressed={view === current}
          onClick={() => {
            if (view === current) return;
            void navigate(
              view === "Statistics"
                ? "/reading-sessions"
                : view === "Books"
                  ? "/journal?view=books"
                  : "/journal",
            );
          }}
        >
          {view}
        </button>
      ))}
    </div>
  );
}
