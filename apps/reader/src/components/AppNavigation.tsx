import { AccountMenu } from "@/components/AccountMenu";
import { APP_HEADER_TOP, APP_PAGE_FRAME, APP_TITLE_TYPE } from "@/components/app-header-styles";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * Navigation without a sidebar. The page titles are the places: the one you
 * are on is in ink, on an underline in the highlighter's ink, and the others
 * are muted. The account menu holds everything else. Library, Highlights
 * and Journal share the frame, so the titles stay in place between them.
 */
export type AppPlace = "library" | "highlights" | "journal";

const PLACES: { place: AppPlace; label: string; to: string }[] = [
  { place: "library", label: "Library", to: "/" },
  { place: "highlights", label: "Highlights", to: "/highlights" },
  { place: "journal", label: "Journal", to: "/journal" },
];

export function PlaceNav({ current }: { current: AppPlace }) {
  return (
    <nav
      aria-label="Places"
      className="flex w-full min-w-0 items-baseline gap-[clamp(7px,3vw,14px)] [container-type:inline-size] md:gap-5"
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
              "text-[clamp(13px,9cqw,22px)] rounded-sm whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background",
              active ? "text-foreground" : "text-muted-foreground/70 hover:text-foreground",
            )}
          >
            <span className="relative isolate inline-block">
              {label}
              {active && (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[96%] left-0 -z-10 h-[0.19em] w-full overflow-visible fill-(--yellow-line)"
                  viewBox="0 0 100 8"
                  preserveAspectRatio="none"
                >
                  <path d="M1 5C20 -2 40 1 56 3S84 7 98 1Q100 0 99 2C88 10 71 8 55 6S21 2 2 7Q0 7 1 5Z" />
                </svg>
              )}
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
