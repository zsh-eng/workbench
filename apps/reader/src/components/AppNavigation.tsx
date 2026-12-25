import { AccountMenu } from "@/components/AccountMenu";
import {
  APP_HEADER_TOP,
  APP_PAGE_FRAME,
  APP_TITLE_TYPE,
} from "@/components/app-header-styles";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * Navigation without a sidebar. The page titles are the places: the one you
 * are on is in ink, on an underline in the highlighter's ink, and the others
 * are muted. The account menu holds everything else. Library, Journal, Highlights
 * and Sessions share the frame, so the titles stay in place between them.
 */
export type AppPlace = "library" | "journal" | "highlights" | "sessions";

const PLACES: { place: AppPlace; label: string; to: string }[] = [
  { place: "library", label: "Library", to: "/" },
  { place: "journal", label: "Journal", to: "/journal" },
  { place: "highlights", label: "Highlights", to: "/highlights" },
  { place: "sessions", label: "Sessions", to: "/reading-sessions" },
];

export function PlaceNav({ current }: { current: AppPlace }) {
  return (
    <nav
      aria-label="Places"
      className="flex w-full min-w-0 items-baseline gap-[clamp(6px,2.5vw,14px)] [container-type:inline-size] md:gap-5"
    >
      {PLACES.map(({ place, label, to }) => {
        const active = place === current;
        return (
          <Link
            key={place}
            to={to}
            aria-current={active ? "page" : undefined}
            className={cn(
              APP_TITLE_TYPE,
              "text-[clamp(12px,6.65cqw,22px)] md:text-[clamp(20px,6cqw,30px)] rounded-sm whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background",
              active
                ? "text-foreground"
                : "text-muted-foreground/70 hover:text-foreground",
            )}
          >
            {/* The band is on the word, so the focus ring keeps the link's
                own corners; its offset clears the band. */}
            <span className={cn(active && "highlighter-underline")}>
              {label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The header of a place. A page can put its own controls before the account
 * menu; the Library also replaces the titles with its search.
 */
export function AppHeader({
  current,
  actions,
  className,
}: {
  current: AppPlace;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn(APP_PAGE_FRAME, APP_HEADER_TOP, className)}>
      <div className="flex h-10 items-center justify-between gap-3">
        <PlaceNav current={current} />
        <div className="flex shrink-0 items-center gap-0.5">
          {actions}
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
