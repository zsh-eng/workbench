import { APP_HEADER_BUTTON } from "@/components/app-header-styles";
import { APPEARANCE_MODES } from "@/components/appearance/Paper";
import { PenMark } from "@/components/PenMark";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Menu } from "@base-ui/react/menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  openInstallSheet,
  useInstallAvailability,
} from "@/features/install/install-offer";
import { getLabRuntime } from "@/features/sync-lab/runtime";
import { useSyncStatus } from "@/features/sync-status/use-sync-status";
import { useAuth } from "@/hooks/use-auth";
import {
  useReaderSettings,
  type AppearanceMode,
} from "@/hooks/use-reader-settings";
import { SyncUnavailableError, useSync } from "@/hooks/use-sync";
import { useToast } from "@/hooks/use-toast";
import { reloadToLatest } from "@/lib/app-update";
import { authClient } from "@/lib/auth-client";
import { useDebugEnabled } from "@/lib/debug-preference";
import { files } from "@/lib/files";
import { signInWithGoogle } from "@/lib/sign-in";
import { syncService } from "@/lib/sync-service";
import { cn } from "@/lib/utils";
import {
  Activity,
  Bug,
  CircleUser,
  Cloud,
  CloudOff,
  Loader2,
  LogIn,
  LogOut,
  MonitorSmartphone,
  Settings,
  SquarePlus,
} from "lucide-react";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router-dom";

/**
 * Account → Activity loads on its first opening, so the code every visit
 * parses stays small. The service worker precaches it, so it opens offline.
 */
const ActivityHistory = lazy(() =>
  import("@/features/sync-history/ActivityHistory").then((module) => ({
    default: module.ActivityHistory,
  })),
);

/**
 * Activity's code can fail to load, for example offline before the service
 * worker has finished its first install, and its view can fail to render.
 * Without this either error would reach the root and blank the app;
 * instead the menu stays and a toast offers a reload. React still logs the
 * error. A failed load stays failed until a reload, as React.lazy keeps it.
 */
class ActivityLoadBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Each mode's pen drawing in the menu's Paper row. */
const MODE_MARKS = {
  light: "sun",
  dark: "moon",
  system: "half",
} as const satisfies Record<AppearanceMode, string>;

function getUserInitials(name: string | null | undefined): string {
  if (!name) return "U";
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

/**
 * Sign-in, sync, appearance and the secondary pages, behind one button at the
 * end of each header. Sync stays quiet while it works; when it needs you
 * (offline, session ended, or failing) its state shows beside the button.
 * A remembered account shows while offline; only the server ends it.
 */
export function AccountMenu() {
  const navigate = useNavigate();
  const debugEnabled = useDebugEnabled();
  const {
    user,
    status: authStatus,
    isAuthenticated,
    isLoading: isAuthLoading,
  } = useAuth();
  const { appearanceMode, setAppearanceMode } = useReaderSettings();
  const { isSyncing, triggerSync } = useSync();
  const syncStatus = useSyncStatus();
  const { toast } = useToast();
  const install = useInstallAvailability();
  const trigger = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  // Activity mounts, closed, as the menu opens: its code loads and its
  // history is read while the menu is up, so it opens with its books. It
  // stays a moment after both close, so the sheet closes on its own spring.
  const activityWanted = menuOpen || activityOpen;
  const [activityShown, setActivityShown] = useState(false);
  if (activityWanted && !activityShown) setActivityShown(true);
  useEffect(() => {
    if (activityWanted || !activityShown) return;
    const timer = setTimeout(() => setActivityShown(false), 1000);
    return () => clearTimeout(timer);
  }, [activityWanted, activityShown]);
  // React.lazy keeps a failed load until a reload; Activity then says so
  // when it's asked for, not when the menu opens.
  const [activityFailed, setActivityFailed] = useState(false);
  // An ended session keeps its account on this device until sign-out.
  const hasAccount = isAuthenticated || authStatus === "expired";
  const showSyncAttention = hasAccount && syncStatus.attention;

  const handleSync = async () => {
    try {
      // Signed out, a retry would only meet another 401.
      if (isAuthenticated) files.retryUploads();
      await triggerSync();
    } catch (error) {
      console.error("Error syncing:", error);
      toast({
        message:
          error instanceof SyncUnavailableError
            ? error.message
            : "Couldn’t sync your library.",
        variant: "destructive",
      });
    }
  };

  const handleGoogleSignIn = async () => {
    try {
      // Back from the redirect, an ended session reads as unknown, not
      // "Sign in again", until the session check answers.
      await signInWithGoogle();
    } catch (error) {
      console.error("Error signing in:", error);
      toast({
        message: "Couldn’t sign in with Google.",
        variant: "destructive",
      });
    }
  };

  const showActivityLoadError = () =>
    toast({
      message: "Couldn't open Activity.",
      description: navigator.onLine
        ? "Reload to try again."
        : "Connect to the internet, then reload.",
      variant: "destructive",
      action: { label: "Reload", onClick: () => window.location.reload() },
    });
  const handleActivityLoadError = () => {
    setActivityFailed(true);
    if (!activityOpen) return;
    setActivityOpen(false);
    showActivityLoadError();
  };

  const handleSignOut = async () => {
    try {
      if (getLabRuntime()) return;
      await authClient.signOut();
      syncService.controller.signOut();
      navigate("/");
      toast({ message: "Signed out." });
    } catch (error) {
      console.error("Error signing out:", error);
      toast({ message: "Couldn’t sign out.", variant: "destructive" });
    }
  };

  if (isAuthLoading) {
    return (
      <span className="grid size-10 place-items-center md:size-11">
        <Skeleton className="size-7 rounded-full md:size-10" />
      </span>
    );
  }

  return (
    <DropdownMenu onOpenChange={setMenuOpen}>
      <div className="flex items-center gap-1.5">
        {showSyncAttention && (
          <span className="text-[12px] text-muted-foreground max-md:hidden">
            {syncStatus.label}
          </span>
        )}
        <DropdownMenuTrigger
          ref={trigger}
          aria-label={
            showSyncAttention ? `Account: ${syncStatus.label}` : "Account"
          }
          title={showSyncAttention ? syncStatus.label : "Account"}
          className={cn(APP_HEADER_BUTTON, "relative")}
        >
          {hasAccount && user ? (
            <Avatar className="size-7 ring-1 ring-foreground/10 md:size-10">
              <AvatarImage src={user.image || undefined} alt="" />
              <AvatarFallback className="text-[11px] md:text-[14px]">
                {getUserInitials(user.name)}
              </AvatarFallback>
            </Avatar>
          ) : (
            <CircleUser
              className="size-[18px] md:size-[24px]"
              strokeWidth={1.6}
            />
          )}
          {showSyncAttention && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-background md:hidden"
            />
          )}
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent align="end" className="w-72">
        {hasAccount && user && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="pb-2">
              <span className="block truncate">{user.name}</span>
              <span className="block truncate text-xs font-normal text-muted-foreground">
                {user.email}
              </span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
        )}
        {hasAccount && (
          <DropdownMenuItem
            disabled={isSyncing || !syncStatus.online}
            aria-label={
              syncStatus.action === "sign-in"
                ? syncStatus.label
                : `Sync now: ${syncStatus.label}`
            }
            title={syncStatus.detail}
            onClick={() => {
              if (syncStatus.action === "reload") reloadToLatest();
              else if (syncStatus.action === "sign-in")
                void handleGoogleSignIn();
              else void handleSync();
            }}
          >
            {syncStatus.busyVisible ? (
              <Loader2 className="animate-spin" />
            ) : syncStatus.online ? (
              <Cloud />
            ) : (
              <CloudOff />
            )}
            {syncStatus.label}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() => {
            if (activityFailed) showActivityLoadError();
            else setActivityOpen(true);
          }}
        >
          <Activity />
          Activity
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {isAuthenticated && (
          <DropdownMenuItem render={<Link to="/devices" />}>
            <MonitorSmartphone />
            Devices
          </DropdownMenuItem>
        )}
        <DropdownMenuItem render={<Link to="/settings" />}>
          <Settings />
          Settings
        </DropdownMenuItem>
        {install.available && (
          <DropdownMenuItem onClick={() => openInstallSheet("menu")}>
            <SquarePlus />
            Install Reader
          </DropdownMenuItem>
        )}
        {debugEnabled && (
          <DropdownMenuItem render={<Link to="/debug" />}>
            <Bug />
            Debug tools
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="pt-2 pb-1 text-xs font-normal text-muted-foreground">
            Paper
          </DropdownMenuLabel>
          {/* Each mode drawn with the pen. The chosen one is filled with the
              highlighter, so its name needs no underline. The menu stays
              open, so the change is seen behind it. */}
          <DropdownMenuRadioGroup
            value={appearanceMode}
            onValueChange={(value) =>
              setAppearanceMode(value as AppearanceMode)
            }
            className="grid grid-cols-3 gap-1 px-1 pt-1 pb-1.5"
          >
            {APPEARANCE_MODES.map((mode) => {
              const selected = appearanceMode === mode.value;
              return (
                <Menu.RadioItem
                  key={mode.value}
                  value={mode.value}
                  aria-label={mode.label}
                  className="flex cursor-default flex-col items-center gap-1 rounded-lg px-1.5 pt-1.5 pb-1 outline-hidden select-none data-[highlighted]:bg-accent"
                >
                  {/* 52 px across in a 60 px box, so the row and its
                      targets keep their height. */}
                  <PenMark
                    mark={MODE_MARKS[mode.value]}
                    strokeWidth={2.6}
                    band={selected}
                    className="h-15 w-13 text-foreground"
                  />
                  <span
                    className={cn(
                      "text-xs",
                      selected
                        ? "font-medium text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {mode.short}
                  </span>
                </Menu.RadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {hasAccount ? (
          <DropdownMenuItem onClick={() => void handleSignOut()}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => void handleGoogleSignIn()}>
            <LogIn />
            Sign in with Google
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
      {/* The menu's root renders nothing of its own; the sheet sits beside it. */}
      {activityShown && !activityFailed && (
        <ActivityLoadBoundary onError={handleActivityLoadError}>
          <Suspense fallback={null}>
            <ActivityHistory
              open={activityOpen}
              onOpenChange={setActivityOpen}
              anchor={trigger}
            />
          </Suspense>
        </ActivityLoadBoundary>
      )}
    </DropdownMenu>
  );
}
