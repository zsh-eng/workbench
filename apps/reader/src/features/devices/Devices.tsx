import { APP_TITLE_TYPE } from "@/components/app-header-styles";
import { SettingsGroup, SettingsSection } from "@/components/appearance/settings-layout";
import { BackToLibrary } from "@/components/ui/back-to-library";
import { Skeleton } from "@/components/ui/skeleton";
import { useSyncDevices } from "@/features/sync-history/device-names";
import { deviceHere } from "@/features/sync-history/device-pill";
import { useAuth } from "@/hooks/use-auth";
import { useDebugEnabled } from "@/lib/debug-preference";
import { getOrCreateDeviceId } from "@/lib/device";
import { cn } from "@/lib/utils";
import type { SessionInfo } from "@/types/session";
import { formatDistanceStrict, differenceInCalendarDays } from "date-fns";
import { ChevronDown, KeyRound, Monitor, Smartphone, Tablet } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { DeviceGlyph, DeviceModel, type DeviceKind } from "./DeviceModel";
import { groupDevices, modelFor, RECENT_MS, type OtherDevice } from "./device-list";
import { useSessions } from "./use-sessions";

const SyncDevices = lazy(() =>
  import("@/features/sync-history/SyncDevices").then((module) => ({
    default: module.SyncDevices,
  })),
);

const note = "text-[13px] leading-[18px] text-muted-foreground";
const circle =
  "grid size-9 shrink-0 place-items-center rounded-full bg-foreground/[0.06] text-foreground/70";

function lastSeen(timestamp: number | null, now: number) {
  if (timestamp === null || !Number.isFinite(timestamp)) return "Date unknown";
  const elapsed = now - timestamp;
  if (elapsed < 60_000) return "Just now";
  if (elapsed < 86_400_000)
    return formatDistanceStrict(timestamp, now, { addSuffix: true, roundingMethod: "floor" });
  const days = Math.floor(elapsed / 86_400_000);
  if (days === 1) return differenceInCalendarDays(now, timestamp) === 1 ? "Yesterday" : "1 day ago";
  return elapsed <= RECENT_MS
    ? days + " days ago"
    : formatDistanceStrict(timestamp, now, { addSuffix: true });
}

function DeviceRow({
  kind,
  title,
  browser,
  older,
  time,
}: {
  kind: DeviceKind;
  title: string;
  browser: string;
  older?: boolean;
  time?: string;
}) {
  const current = time === undefined;
  return (
    <div className={cn("flex items-center gap-3.5", current ? "min-h-[86px]" : "min-h-[72px]")}>
      <div className="grid w-11 shrink-0 place-items-center">
        {older ? (
          <span className={circle}>
            <DeviceGlyph kind={kind} />
          </span>
        ) : (
          <DeviceModel
            kind={kind}
            motion={current ? "current" : undefined}
            className={current ? "size-[60px] -mx-2" : "size-11"}
          />
        )}
      </div>
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1 py-3",
          !current && "group-not-first:border-t group-not-first:border-foreground/[0.07]",
        )}
      >
        <div className="min-w-0">
          <h3
            className={cn(
              "font-medium leading-[21px] tracking-[-0.01em] wrap-anywhere",
              current ? "text-base" : "text-[15px]",
            )}
          >
            {title || "Another device"}
          </h3>
          {browser && <p className={cn(note, "mt-0.5 wrap-anywhere")}>{browser}</p>}
        </div>
        {current ? (
          <span className="rounded-[7px] bg-background px-2 py-1 text-xs font-medium ring-1 ring-foreground/[0.07]">
            This device
          </span>
        ) : (
          <span className={cn(note, "tabular-nums")}>{time}</span>
        )}
      </div>
    </div>
  );
}

function DeviceRows({
  entries,
  older,
  now,
}: {
  entries: OtherDevice[];
  older?: boolean;
  now: number;
}) {
  return (
    <ul>
      {entries.map((device) => (
        <li key={device.clientId} className="group">
          <DeviceRow
            kind={modelFor(device)}
            title={device.label}
            browser={device.browser || "Unknown browser"}
            time={lastSeen(device.lastSeen, now)}
            older={older}
          />
        </li>
      ))}
    </ul>
  );
}

function Disclosure({
  title,
  count,
  children,
  icon,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="group/disclosure" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {icon}
        {title}
        <span className={cn(note, "ml-auto font-normal tabular-nums")}>{count}</span>
        <ChevronDown
          aria-hidden
          className="size-4 text-muted-foreground group-open/disclosure:rotate-180"
        />
      </summary>
      {open && children}
    </details>
  );
}

function SessionRow({ session, now }: { session: SessionInfo; now: number }) {
  const Icon =
    session.deviceType === "mobile"
      ? Smartphone
      : session.deviceType === "tablet"
        ? Tablet
        : Monitor;
  return (
    <li className="flex items-center gap-3.5 py-3">
      <span className={circle}>
        <Icon aria-hidden className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium wrap-anywhere">
          {session.browser.name} {session.browser.version}
        </h3>
        <div className={cn(note, "flex flex-wrap justify-between gap-x-2")}>
          <span className="wrap-anywhere">
            {session.os.name} {session.os.version}
          </span>
          <span>
            {session.isCurrent ? "This browser" : lastSeen(Date.parse(session.updatedAt), now)}
          </span>
        </div>
      </div>
    </li>
  );
}

function DeviceList() {
  const devices = useSyncDevices();
  const sessions = useSessions();
  const [now, setNow] = useState(Date.now);
  const [localId] = useState(getOrCreateDeviceId);
  const { current, recent, older, nextChange } = groupDevices(devices.data ?? [], localId, now);
  const here = deviceHere();
  const session = sessions.data?.find((s) => s.isCurrent);
  const browser = current?.browser || session?.browser.name.replace(/^Mobile /, "") || "";
  const otherSessions = sessions.data?.filter((s) => !s.isCurrent) ?? [];

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setTimeout(update, Math.min(60_000, Math.max(1, nextChange - Date.now())));
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [now, nextChange]);

  return (
    <div className="space-y-7">
      <SettingsGroup>
        <DeviceRow
          title={here.label === "device" ? current?.label || "Reader" : here.label}
          kind={modelFor(
            here.label === "device" && current
              ? current
              : { label: here.label, deviceType: here.type },
          )}
          browser={browser}
        />
      </SettingsGroup>
      {devices.isError || devices.isPaused ? (
        <p className={cn(note, "px-[17px]")} role="status">
          {devices.data ? "Showing saved device activity." : "Couldn’t load other devices."}{" "}
          {devices.isPaused ? (
            "You’re offline."
          ) : (
            <button
              type="button"
              className="text-foreground underline underline-offset-2"
              onClick={() => void devices.refetch()}
            >
              Try again
            </button>
          )}
        </p>
      ) : null}
      {!devices.data && devices.isLoading && <Skeleton className="h-[72px] rounded-2xl" />}
      {recent.length + older.length > 0 ? (
        <SettingsSection id="other-devices" title="Other devices">
          <SettingsGroup>
            {recent.length > 0 && <DeviceRows entries={recent} now={now} />}
            {older.length > 0 && (
              <Disclosure title="Older devices" count={older.length}>
                <p className={cn(note, "border-b border-foreground/[0.07] pb-3")}>
                  Last active more than 30 days ago.
                </p>
                <DeviceRows entries={older} older now={now} />
              </Disclosure>
            )}
          </SettingsGroup>
          {!recent.length && (
            <p className={cn(note, "mt-2 px-[17px]")}>
              No other devices have been active in the last 30 days.
            </p>
          )}
        </SettingsSection>
      ) : devices.data && !devices.isError && !devices.isPaused ? (
        <p className={cn(note, "px-[17px]")}>No other devices have connected to Reader.</p>
      ) : null}
      <SettingsGroup>
        <Disclosure
          title="Signed-in browsers"
          count={sessions.isError || sessions.isPaused ? undefined : sessions.data?.length}
          icon={<KeyRound aria-hidden className="mr-1 size-[18px] text-muted-foreground" />}
        >
          {sessions.isError || sessions.isPaused ? (
            <p role="status" className={cn(note, "pb-4")}>
              Couldn’t check signed-in browsers.{" "}
              {sessions.isPaused ? (
                "You’re offline."
              ) : (
                <button
                  type="button"
                  className="text-foreground underline underline-offset-2"
                  onClick={() => void sessions.refetch()}
                >
                  Try again
                </button>
              )}
            </p>
          ) : sessions.isPending ? (
            <Skeleton className="mb-4 h-12" />
          ) : sessions.data.length === 0 ? (
            <p className={cn(note, "pb-4")}>No signed-in browsers to show.</p>
          ) : (
            <>
              <p className={cn(note, "pb-3")}>Your account is signed in on these browsers.</p>
              <ul className="divide-y divide-foreground/[0.07] border-t border-foreground/[0.07]">
                {session && <SessionRow session={session} now={now} />}
                {otherSessions.map((s) => (
                  <SessionRow key={s.id} session={s} now={now} />
                ))}
              </ul>
            </>
          )}
        </Disclosure>
      </SettingsGroup>
    </div>
  );
}

export function Devices() {
  const { isAuthenticated, isLoading } = useAuth();
  const debugEnabled = useDebugEnabled();
  if (!isLoading && !isAuthenticated) return <Navigate to="/" replace />;
  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-2xl px-4 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-8 md:px-6 md:py-10">
        <header className="mb-8">
          <div className="grid grid-cols-[2rem_1fr_2rem] items-center gap-3 md:block">
            <BackToLibrary />
            <h1
              className={cn(
                "text-center text-balance text-foreground md:px-[17px] md:text-left",
                APP_TITLE_TYPE,
              )}
            >
              Devices
            </h1>
            <div className="size-8 md:hidden" aria-hidden="true" />
          </div>
        </header>
        {isLoading ? (
          <Skeleton role="status" aria-label="Loading devices" className="h-[86px] rounded-2xl" />
        ) : (
          <DeviceList />
        )}
        {!isLoading && isAuthenticated && debugEnabled && (
          <div className="mt-10">
            <Suspense>
              <SyncDevices />
            </Suspense>
          </div>
        )}
      </div>
    </div>
  );
}
