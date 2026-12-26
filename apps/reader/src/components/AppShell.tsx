import { MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useOutlet } from "react-router-dom";

function getRouteTransitionKey(pathname: string): string {
  // A book change is navigation within the Reader, not a new product screen.
  if (pathname.startsWith("/reader/")) return "/reader";
  if (pathname === "/sessions") return "/devices";
  // These destinations share a header. Switch contents in place instead
  // of rendering two live lists for the duration of a crossfade.
  if (pathname === "/" || /^\/(journal|reading-sessions|highlights)\/?$/.test(pathname))
    return "/places";
  return pathname;
}

const AppShellReadinessContext = createContext<((ready: boolean) => void) | null>(null);

export function useAppShellReady(ready: boolean): void {
  const reportReady = useContext(AppShellReadinessContext);

  useLayoutEffect(() => {
    if (ready) reportReady?.(true);
  }, [ready, reportReady]);
}

/**
 * Persistent product shell: one screen at a time, crossfading between routes.
 * There is no sidebar; each screen carries its own navigation.
 */
export function AppShell() {
  const location = useLocation();
  const outlet = useOutlet();

  const isReaderRoute = location.pathname.startsWith("/reader/");
  const routeTransitionKey = getRouteTransitionKey(location.pathname);
  const [libraryReady, setLibraryReady] = useState(location.pathname !== "/");
  const [readyLocationKey, setReadyLocationKey] = useState(() =>
    location.pathname === "/" ? "" : location.key,
  );
  // Local screens must not wait for the remote session check. Account controls
  // already show their own pending state while authentication is unresolved.
  const canReveal = location.pathname !== "/" || libraryReady;
  const [hasRevealed, setHasRevealed] = useState(canReveal);
  // On the initial Library load, keep the complete page transparent until the
  // shell and the Library readiness gate are both open. This preserves the
  // atomic reveal while allowing the finished surface to fade in once.
  const routeContentReady =
    location.pathname !== "/" || (hasRevealed && readyLocationKey === location.key);

  const handleRouteReady = useCallback(
    (ready: boolean) => {
      if (!ready) return;
      setLibraryReady(true);
      setReadyLocationKey(location.key);
    },
    [location.key],
  );

  if (canReveal && !hasRevealed) setHasRevealed(true);

  // Opening a book shrinks the document before any effect can read scrollY,
  // so remember each screen's position while it scrolls instead. A book
  // opened from Highlights still returns to the Library: each screen gets
  // its own position back, not the last screen's.
  const scrollByPath = useRef(new Map<string, number>());
  const returningFromReader = useRef(false);
  useEffect(() => {
    const remember = () => {
      const { pathname } = window.location;
      if (!pathname.startsWith("/reader/")) scrollByPath.current.set(pathname, window.scrollY);
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, []);

  // The returning screen has its full height only once it reports ready.
  useLayoutEffect(() => {
    if (isReaderRoute || !routeContentReady || !returningFromReader.current) return;
    window.scrollTo(0, scrollByPath.current.get(location.pathname) ?? 0);
    returningFromReader.current = false;
  }, [isReaderRoute, location.pathname, routeContentReady]);

  useLayoutEffect(() => {
    if (!isReaderRoute) return;

    const { body, documentElement } = document;
    const previousBodyStyles = {
      left: body.style.left,
      overflow: body.style.overflow,
      overscrollBehavior: body.style.overscrollBehavior,
      position: body.style.position,
      right: body.style.right,
      top: body.style.top,
      width: body.style.width,
    };
    const previousDocumentStyles = {
      overflow: documentElement.style.overflow,
      overscrollBehavior: documentElement.style.overscrollBehavior,
    };
    // iOS Safari can still move the document viewport when the page is a
    // fixed, non-scrollable layout. Lock the document itself while Reader is
    // active; descendant sheet scroll containers remain independently usable.
    body.style.position = "fixed";
    body.style.top = "0px";
    body.style.left = "0px";
    body.style.right = "0px";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    documentElement.style.overflow = "hidden";
    documentElement.style.overscrollBehavior = "none";
    window.scrollTo(0, 0);

    return () => {
      body.style.left = previousBodyStyles.left;
      body.style.overflow = previousBodyStyles.overflow;
      body.style.overscrollBehavior = previousBodyStyles.overscrollBehavior;
      body.style.position = previousBodyStyles.position;
      body.style.right = previousBodyStyles.right;
      body.style.top = previousBodyStyles.top;
      body.style.width = previousBodyStyles.width;
      documentElement.style.overflow = previousDocumentStyles.overflow;
      documentElement.style.overscrollBehavior = previousDocumentStyles.overscrollBehavior;
      returningFromReader.current = true;
    };
  }, [isReaderRoute]);

  return (
    <AppShellReadinessContext.Provider value={handleRouteReady}>
      <div
        className={cn("flex min-h-svh w-full bg-background", !hasRevealed && "invisible")}
        aria-hidden={!hasRevealed}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-background focus:px-4 focus:py-3 focus:text-foreground focus:outline-2 focus:outline-ring"
          onClick={() => document.getElementById("main-content")?.focus()}
        >
          Skip to content
        </a>
        <main
          id="main-content"
          tabIndex={-1}
          className={cn(
            "relative flex min-w-0 flex-1 flex-col bg-background outline-none",
            isReaderRoute
              ? "h-dvh min-h-0 overflow-hidden overscroll-none"
              : "min-h-svh overflow-x-clip",
          )}
        >
          <div className="grid min-h-0 flex-1">
            <AnimatePresence initial={false} mode="sync">
              <RouteScreen key={routeTransitionKey} ready={routeContentReady}>
                {outlet}
              </RouteScreen>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </AppShellReadinessContext.Provider>
  );
}

// The outgoing screen can still be visible during the fade, but its
// controls should no longer receive clicks, focus or screen-reader input.
function RouteScreen({ ready, children }: { ready: boolean; children: React.ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return (
    <motion.div
      inert={!present}
      aria-hidden={!present || undefined}
      className={cn(
        "col-start-1 row-start-1 min-h-0 min-w-0",
        // The departing screen must not extend the new page's scroll range.
        !present && "absolute inset-0 overflow-clip",
      )}
      initial={{ opacity: 0 }}
      animate={{ opacity: ready ? 1 : 0 }}
      exit={{ opacity: 0 }}
      transition={reduced ? { duration: 0 } : MOTION.viewFade}
    >
      {children}
    </motion.div>
  );
}
