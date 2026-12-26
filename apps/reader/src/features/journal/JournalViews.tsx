import { useNavigate, useSearchParams } from "react-router-dom";
import { PlaceViews } from "@/components/PlaceViews";

const VIEWS = [
  { value: "Timeline", label: "Timeline", mark: "calendar" },
  { value: "Statistics", label: "Statistics", mark: "chart" },
  { value: "Books", label: "Books", mark: "book" },
] as const;

export function JournalViews({ current }: { current: "Timeline" | "Books" | "Statistics" }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (
    <PlaceViews
      label="Journal view"
      choices={VIEWS}
      value={current}
      onChange={(view) => {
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
    />
  );
}
