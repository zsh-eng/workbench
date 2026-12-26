import { RestoreFrame, SyncBoundary } from "@/components/sync-status";
import ImagesActivityPill from "@/components/images/images-activity-pill";
import CommandShortcut from "@/components/nav/command-shortcut";
import NavBar from "@/components/nav/nav-bar.tsx";
import { SpacedIcon } from "@/components/nav/spaced-icon";
import SessionExpiredBanner from "@/components/session-expired-banner";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { Toaster } from "@/components/ui/sonner.tsx";
import UpdatePill, { UpdateHost } from "@/components/update-pill";
import { cachedStatsPage, loadStatsPage } from "@/routes/stats-page";
import { startStatsCache } from "@/lib/db/stats-cache";
import SyncEngine from "@/lib/sync/engine.ts";
import { cn } from "@/lib/utils.ts";
import ReviewRoute from "@/routes/Review.tsx";
import { useCompactWindow } from "@/components/hooks/use-compact-window";
import { CircleAlert, CircleCheck } from "lucide-react";
import { lazy, Suspense, type ComponentType } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";

// While another tab installs a release, an older page can lose access
// to a chunk it never opened. Keep the rest of the app usable.
function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    try {
      return await load();
    } catch (error) {
      console.error("Could not load page", error);
      return {
        default: function Unavailable() {
          return (
            <div role="alert" className="col-span-12 text-center">
              <p>Could not open this page. Check your connection.</p>
              <button className="text-primary underline" onClick={() => window.location.reload()}>
                Reload Spaced
              </button>
            </div>
          );
        },
      };
    }
  });
}

const ElementsRoutes = lazy(() => import("@/elements/ElementsRoutes"));
// Review is the landing page. Installed clients can open every other
// screen offline from the service worker's precache.
const AllCardsRoute = lazyPage(() => import("@/routes/AllCardsRoute"));
const CreateFlashcardRoute = lazyPage(() => import("@/routes/CreateFlashcardRoute"));
const DeckRoute = lazyPage(() => import("@/routes/DeckRoute"));
const DecksRoute = lazyPage(() => import("@/routes/DecksRoute"));
const ImagesRoute = lazyPage(() => import("@/routes/ImagesRoute"));
const ImportRoute = lazyPage(() => import("@/routes/ImportRoute"));
const LoginSuccessRoute = lazyPage(() => import("@/routes/LoginSuccessRoute"));
const ProfileRoute = lazyPage(() => import("@/routes/ProfileRoute"));
const SavedRoute = lazyPage(() => import("@/routes/SavedRoute"));
const SuspendedCardsRoute = lazyPage(() => import("@/routes/SuspendedCardsRoute"));
const LazyStatsRoute = lazyPage(loadStatsPage);

// The Elements page and its frames show sample data, so they do not sync.
if (!location.pathname.startsWith("/debug/elements")) {
  SyncEngine.start();
  startStatsCache(SyncEngine);
}
export default function App() {
  const isMobile = useCompactWindow();

  return (
    <BrowserRouter>
      <ThemeProvider>
        <Toaster
          position={isMobile ? "top-center" : "top-right"}
          icons={{
            success: <CircleCheck className="text-primary size-5" />,
            error: <CircleAlert className="text-destructive size-5" />,
            // close: <X className='text-muted-foreground size-3' />,
          }}
          theme="light"
          // Sonner's own z-index is far above every layer; use the scale.
          style={{ zIndex: "var(--z-index-toast)" }}
          toastOptions={{
            closeButton: true,
            duration: 2000,
            unstyled: true,
            classNames: {
              toast:
                "bg-background rounded-xl w-80 py-4 pl-5 pr-4 shadow-sm flex gap-2 items-center",
              title: "text-sm",
              description: "text-xs",
              icon: "size-4",
              actionButton:
                "ml-auto shrink-0 text-xs font-semibold px-3 py-2 bg-primary text-primary-foreground rounded-md cursor-pointer active:scale-95 transition-all",
            },
          }}
        />
        <Routes>
          <Route
            path="/debug/elements/*"
            element={
              <Suspense fallback={null}>
                <ElementsRoutes />
              </Suspense>
            }
          />
          <Route path="*" element={<AppShell />} />
        </Routes>
      </ThemeProvider>
    </BrowserRouter>
  );
}

function StatsRoute() {
  return cachedStatsPage() ?? <LazyStatsRoute />;
}

function AppShell() {
  return (
    <div className="font-sans antialiased">
      <CommandShortcut />
      <SpacedIcon />
      <NavBar />
      <SessionExpiredBanner />
      <ImagesActivityPill />
      <UpdateHost />
      <UpdatePill />
      {/* The content layer: nothing that a page stacks rises above the chrome. */}
      <main
        className={cn(
          "isolate grid grid-cols-12 gap-x-6 items-start",
          "px-2 md:px-0 pt-20 md:pt-8 pb-(--tabbar-space) md:pb-12",
          "min-h-screen grid-rows-[min-content_1fr]",
          "bg-muted dark:bg-background",
        )}
      >
        <SyncBoundary>
          <Suspense fallback={<RestoreFrame page="list" />}>
            <Routes>
              <Route path="/" element={<ReviewRoute />} />
              <Route path="/decks" element={<DecksRoute />} />
              <Route path="/decks/_all" element={<AllCardsRoute />} />
              <Route path="/decks/_suspended" element={<SuspendedCardsRoute />} />
              <Route path="/decks/:deckId" element={<DeckRoute />} />
              <Route path="/saved" element={<SavedRoute />} />
              <Route path="/create" element={<CreateFlashcardRoute />} />
              <Route path="/profile" element={<ProfileRoute />} />
              <Route
                path="/stats"
                element={
                  <Suspense fallback={null}>
                    <StatsRoute />
                  </Suspense>
                }
              />
              <Route path="/login-success" element={<LoginSuccessRoute />} />
              <Route path="/import" element={<ImportRoute />} />
              <Route path="/images" element={<ImagesRoute />} />
            </Routes>
          </Suspense>
        </SyncBoundary>
      </main>
    </div>
  );
}
