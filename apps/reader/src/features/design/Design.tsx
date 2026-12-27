import { APPEARANCE_MODES } from "@/components/appearance/Paper";
import { PageLoadBoundary } from "@/components/PageLoadBoundary";
import { PenMark } from "@/components/PenMark";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { cn } from "@/lib/utils";
import { ChevronLeft } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { Link, NavLink } from "react-router-dom";

const PartsPage = lazy(() =>
  import("./parts/PartsPage").then((module) => ({
    default: module.PartsPage,
  })),
);
const ScreensPage = lazy(() =>
  import("./screens/ScreensPage").then((module) => ({
    default: module.ScreensPage,
  })),
);

const PAGES = [
  { id: "parts", label: "Parts", to: "/design" },
  { id: "screens", label: "Screens", to: "/design/screens" },
] as const;

/** Each paper drawn with the pen, as the account menu draws it. */
const MODE_MARKS = { light: "sun", dark: "moon", system: "half" } as const;

/**
 * Design: Reader's parts and screens, each page a bento of real components
 * on sample data. It is public: no Debug mode, no account. It writes
 * nothing of the visitor's but the paper, the app's own setting, which they
 * choose here or in a sheet's Appearance. It reads their library only for
 * Screens' Yours (docs/DESIGN.md).
 */
export function Design({ page }: { page: "parts" | "screens" }) {
  useEffect(() => {
    document.title = `${page === "parts" ? "Parts" : "Screens"} · Reader design`;
    return () => {
      document.title = "Reader";
    };
  }, [page]);
  return (
    <div className="min-h-svh bg-background text-foreground">
      <DesignBar page={page} />
      <main className="mx-auto max-w-[1760px] px-4 pb-12 md:px-6 xl:px-12">
        <PageLoadBoundary>
          <Suspense fallback={<div className="min-h-[60svh]" />}>
            {page === "parts" ? <PartsPage /> : <ScreensPage />}
          </Suspense>
        </PageLoadBoundary>
      </main>
    </div>
  );
}

/**
 * The bar: the way back to Reader, the two pages, and the paper, drawn
 * with the pen. The paper is the app's own, as in the account menu.
 */
function DesignBar({ page }: { page: "parts" | "screens" }) {
  const { appearanceMode, setAppearanceMode } = useReaderSettings();
  return (
    <header className="mx-auto flex h-[84px] max-w-[1760px] items-center justify-between gap-1 px-3 sm:gap-4 md:px-6 xl:px-[54px]">
      <div className="flex min-w-0 items-center gap-3 sm:gap-[26px]">
        <Link
          to="/"
          className="-my-2 flex items-center gap-[7px] rounded-sm py-2 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          Reader
        </Link>
        <nav aria-label="Design pages">
          <ul className="flex items-center gap-3 font-serif text-[21px] sm:gap-5 sm:text-2xl leading-[1.2]">
            {PAGES.map((link) => (
              <li key={link.id}>
                <NavLink
                  to={link.to}
                  end
                  aria-current={page === link.id ? "page" : undefined}
                  className={cn(
                    "rounded-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    page === link.id
                      ? "highlighter-underline text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div role="group" aria-label="Paper" className="flex shrink-0 items-center gap-1">
        {APPEARANCE_MODES.map((mode) => {
          const chosen = appearanceMode === mode.value;
          return (
            <button
              key={mode.value}
              type="button"
              aria-pressed={chosen}
              aria-label={mode.label}
              title={mode.label}
              onClick={() => setAppearanceMode(mode.value)}
              className="grid size-8 sm:size-9 cursor-pointer place-items-center rounded-md text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <PenMark
                mark={MODE_MARKS[mode.value]}
                strokeWidth={2.6}
                band={chosen}
                className="size-[26px]"
              />
            </button>
          );
        })}
      </div>
    </header>
  );
}
