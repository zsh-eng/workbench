import { BookSearchProvider } from "@/features/library/book-index";
import { EarlierIndex } from "@/features/earlier/store";
import { readerBookId } from "@/lib/book-url";
import { JournalPage } from "@/features/journal/JournalPage";
import { MotionConfig } from "motion/react";
import { lazy, Suspense, use, useState, type ComponentType, type ReactNode } from "react";
import { AppRouter } from "@/features/sync-lab/AppLocation";
import { Settings } from "@/features/settings/Settings";
import { DebugGate } from "@/features/settings/DebugGate";
import "@/App.css";
import { AppShell } from "@/components/AppShell";
import { PageLoadBoundary } from "@/components/PageLoadBoundary";
import { Highlights } from "@/features/highlights/Highlights";
import { Library } from "@/features/library/Library";
import { loadReader } from "@/features/reader/load-reader";
import { BackgroundActivityHost } from "@/features/background-activity/BackgroundActivityHost";
import { InstallOfferHost } from "@/features/install/InstallOfferHost";
import { hostsInstallOffer } from "@/features/install/install-offer";
import { Devices } from "@/features/devices/Devices";
import { LiftMenuHost } from "@/components/ui/lift-menu";
import { LiftToastHost } from "@/components/ui/lift-toast";
import { EpubImportProvider } from "@/features/library/use-epub-import";
import { ReaderSettingsProvider } from "@/hooks/use-reader-settings";
import { SyncProvider } from "@/hooks/use-sync";
import { useFileUploads } from "@/hooks/use-file-uploads";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Navigate, Route, Routes, useLocation, useParams, useSearchParams } from "react-router-dom";

import { getLabRuntime, registerLabDrain } from "@/features/sync-lab/runtime";

/** Loads a page's module only when its route renders. */
function lazyPage<Name extends string>(
  load: () => Promise<Record<Name, ComponentType>>,
  name: Name,
) {
  return lazy(() => load().then((module) => ({ default: module[name] })));
}

/**
 * The Reader, out of the bundle the Library paints with (`load-reader.ts`).
 * `use` renders code that has already loaded at once; React.lazy would show
 * its fallback for a moment, then hold the page back by React's 300 ms reveal
 * throttle. With no Suspense boundary above, code still loading keeps the
 * Library on screen.
 */
function ReaderRoute() {
  const { Reader } = use(loadReader());
  const { bookId: segment } = useParams<"bookId">();
  const bookId = readerBookId(segment!);
  const [params] = useSearchParams();
  const location = useLocation();
  const requested = params.get("highlight") ?? location.state?.adoptedHighlight ?? null;
  // During exit the outgoing route still has this book's params but sees
  // the next screen's location. Don't mount a normal reader for that fade.
  const [target, setTarget] = useState(requested);
  if (location.pathname.startsWith("/reader/") && target !== requested) setTarget(requested);
  return <Reader key={JSON.stringify([bookId, target])} bookId={bookId} />;
}

// Debug pages stay out of the bundle that every visit loads.
const DebugTools = lazyPage(() => import("@/features/settings/DebugTools"), "DebugTools");
const ReaderDebug = lazyPage(() => import("@/features/reader/debug"), "ReaderDebug");
const ReaderJumpHistoryDebug = lazyPage(
  () => import("@/features/reader/debug/ReaderJumpHistoryDebug"),
  "ReaderJumpHistoryDebug",
);
const ReaderDiagnostics = lazyPage(
  () => import("@/features/reader/diagnostics/ReaderDiagnostics"),
  "ReaderDiagnostics",
);
const ReaderTraceViewer = lazyPage(
  () => import("@/features/reader/diagnostics/ReaderTraceViewer"),
  "ReaderTraceViewer",
);
const ReadingPrompts = lazyPage(
  () => import("@/features/reader/debug/ReadingPrompts"),
  "ReadingPrompts",
);
const ReaderChromeDebug = lazyPage(
  () => import("@/features/reader/debug/ReaderChromeDebug"),
  "ReaderChromeDebug",
);
const SheetLab = lazyPage(() => import("@/features/sheet-lab/SheetLab"), "SheetLab");
const NotesLab = lazyPage(() => import("@/features/notes-lab/NotesLab"), "NotesLab");
const Experiments = lazyPage(() => import("@/features/experiments/Experiments"), "Experiments");
// The Design pages are public, and stay out of every other page's bundle.
const Design = lazy(() =>
  import("@/features/design/Design").then((module) => ({
    default: module.Design,
  })),
);
const DesignFrame = lazyPage(() => import("@/features/design/screens/DesignFrame"), "DesignFrame");

/** A public page, loaded on demand. */
function PublicPage({ children }: { children: ReactNode }) {
  return (
    <PageLoadBoundary>
      <Suspense fallback={null}>{children}</Suspense>
    </PageLoadBoundary>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Most queries read local data. Network queries must set their own mode.
      networkMode: "always",
    },
  },
});

// A snapshot waits for final checkpoint mutations issued during Reader unmount.
registerLabDrain(
  () =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (queryClient.isMutating() || queryClient.isFetching()) return;
        unsubscribeMutations();
        unsubscribeQueries();
        resolve();
      };
      const unsubscribeMutations = queryClient.getMutationCache().subscribe(check);
      const unsubscribeQueries = queryClient.getQueryCache().subscribe(check);
      check();
    }),
);

/**
 * Starts durable file uploads once for the mounted application.
 */
function FileUploadInitializer({ children }: { children: React.ReactNode }) {
  useFileUploads();
  return <>{children}</>;
}

/**
 * A page that needs Debug mode, loaded on demand. The service worker keeps
 * its code after the first visit, so a first visit offline cannot open it.
 */
function DebugPage({
  children,
  loading,
}: {
  children: ReactNode;
  /** Shown while the page loads. */
  loading?: string;
}) {
  return (
    <DebugGate>
      <PageLoadBoundary>
        <Suspense
          fallback={
            loading ? <div className="p-8 text-sm text-muted-foreground">{loading}</div> : null
          }
        >
          {children}
        </Suspense>
      </PageLoadBoundary>
    </DebugGate>
  );
}

function LibraryRoutes({ children }: { children: ReactNode }) {
  return (
    <BookSearchProvider>
      <Routes>{children}</Routes>
    </BookSearchProvider>
  );
}

function App({ children }: { children?: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <ReaderSettingsProvider>
          <SyncProvider>
            <FileUploadInitializer>
              <AppRouter>
                <EpubImportProvider>
                  <EarlierIndex />
                  <LibraryRoutes>
                    <Route element={<AppShell />}>
                      <Route index element={<Library />} />
                      <Route
                        path="/reader/:bookId"
                        element={
                          <PageLoadBoundary>
                            <ReaderRoute />
                          </PageLoadBoundary>
                        }
                      />
                      <Route path="/highlights" element={<Highlights />} />
                      <Route path="/devices" element={<Devices />} />
                      <Route path="/journal" element={<JournalPage />} />
                      <Route path="/settings" element={<Settings />} />
                      <Route
                        path="/debug"
                        element={
                          <DebugPage>
                            <DebugTools />
                          </DebugPage>
                        }
                      />
                      <Route path="/reading-sessions" element={<JournalPage />} />
                      <Route
                        path="/reader-traces"
                        element={
                          <DebugPage>
                            <ReaderTraceViewer />
                          </DebugPage>
                        }
                      />
                      <Route path="/sessions" element={<Navigate to="/devices" replace />} />
                    </Route>
                    <Route
                      path="/debug/reading-prompts"
                      element={
                        <DebugPage>
                          <ReadingPrompts />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/debug/jump-history"
                      element={
                        <DebugPage>
                          <ReaderJumpHistoryDebug />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/debug/reader/:bookId"
                      element={
                        <DebugPage>
                          <ReaderDebug />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/debug/chrome-accessories"
                      element={
                        <DebugPage loading="Loading preview…">
                          <ReaderChromeDebug />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/debug/notes-lab"
                      element={
                        <DebugPage loading="Loading Notes Lab…">
                          <NotesLab />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/debug/experiments"
                      element={
                        <DebugPage loading="Loading experiments…">
                          <Experiments />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/design"
                      element={
                        <PublicPage>
                          <Design page="parts" />
                        </PublicPage>
                      }
                    />
                    <Route
                      path="/design/screens"
                      element={
                        <PublicPage>
                          <Design page="screens" />
                        </PublicPage>
                      }
                    />
                    <Route
                      path="/design/frame/:frameId"
                      element={
                        <PublicPage>
                          <DesignFrame />
                        </PublicPage>
                      }
                    />
                    <Route path="/debug/elements" element={<Navigate to="/design" replace />} />
                    <Route
                      path="/debug/sheet-lab"
                      element={
                        <DebugPage>
                          <SheetLab />
                        </DebugPage>
                      }
                    />
                    <Route
                      path="/diagnostics/reader"
                      element={
                        <DebugPage>
                          <ReaderDiagnostics />
                        </DebugPage>
                      }
                    />
                  </LibraryRoutes>
                  <LiftMenuHost />
                  <LiftToastHost />
                  {/* A Design frame's driver (features/design/screens/frame). */}
                  {children}
                  {/* Frames show one screen; offline notices are noise there. */}
                  {!getLabRuntime() && !location.pathname.startsWith("/design/frame/") && (
                    <BackgroundActivityHost />
                  )}
                  {hostsInstallOffer() && <InstallOfferHost />}
                </EpubImportProvider>
              </AppRouter>
            </FileUploadInitializer>
          </SyncProvider>
        </ReaderSettingsProvider>
      </QueryClientProvider>
    </MotionConfig>
  );
}

export default App;
