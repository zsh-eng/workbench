import { Link } from "react-router-dom";
import { countKept, downloadAll, stopDownload, useOffline } from "../offline";
import { useArticles, useSession, useStatusText } from "../state";
import { useEffect, useLayoutEffect, useRef } from "react";
import {
  BookOpen,
  CloudDownload,
  History,
  Clock,
  FileText,
  LogOut,
  ChevronRight,
  Paintbrush,
  ChevronLeft,
  List,
  AlignLeft,
  PanelTop,
  Type,
  Palette,
} from "lucide-react";
import {
  PreferenceIcon,
  ModePicker,
  Choice,
  PreferencePicker,
  PreferenceGroup,
  ReadingSample,
  SwitchRow,
} from "../Preferences";
import {
  names,
  readingStyle,
  TypeEditor,
  type StudyPreferences,
} from "./Study";
import { palettes, ThemeGrid, type PaletteName } from "./Themes";
import "./colours.css";
import { syncAction, leave } from "../ui";

function Account() {
  const status = useStatusText();
  const session = useSession();
  const sync = syncAction(session, status);
  const links = [
    ["History", "/history", History],
    ["Reading time", "/reading", Clock],
    ["Article text", "/copies", FileText],
  ] as const;
  return (
    <PreferenceGroup title="Account" caption={session.account.email}>
      <button
        className="preference-row"
        title={status.detail}
        onClick={sync.run}
      >
        <PreferenceIcon icon={sync.icon} />
        <span className="pref-label">{sync.label}</span>
        <span className="pref-value">{status.label}</span>
      </button>
      {links.map(([name, path, icon]) => (
        <Link
          key={path}
          className="preference-row"
          to={path}
          state={{ fromSettings: true }}
        >
          <PreferenceIcon icon={icon} />
          <span className="pref-label">{name}</span>
          <ChevronRight aria-hidden size={16} />
        </Link>
      ))}
      <button className="preference-row" onClick={() => void leave(session)}>
        <PreferenceIcon icon={LogOut} />
        <span className="pref-label">Sign out</span>
      </button>
    </PreferenceGroup>
  );
}

export function SettingsFrame({
  preferences,
  title,
  backLabel,
  back,
  children,
}: {
  preferences: StudyPreferences;
  title: string;
  backLabel: string;
  back: () => void;
  children: React.ReactNode;
}) {
  const { prefs } = preferences;
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector(".detent-sheet-overlay, .menu, dialog[open]")
      )
        return;
      event.preventDefault();
      back();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back]);
  return (
    <main
      className="preferences shelf-settings type-study"
      data-detail={title !== "Settings" || undefined}
      data-palette={prefs.palette}
      data-colour={prefs.mode}
    >
      <header className="preference-nav">
        <button aria-label={backLabel} onClick={back}>
          <ChevronLeft size={25} strokeWidth={2.4} />
        </button>
        <h1 tabIndex={-1} ref={heading}>
          {title}
        </h1>
      </header>
      {children}
    </main>
  );
}

export function ShelfSettings({
  connected,
  preferences,
  back,
  backLabel,
}: {
  connected: boolean;
  preferences: StudyPreferences;
  back: () => void;
  backLabel: string;
}) {
  const { prefs, change, style } = preferences;
  return (
    <SettingsFrame
      title="Settings"
      preferences={preferences}
      back={back}
      backLabel={backLabel}
    >
      <PreferenceGroup title="Appearance">
        <ModePicker
          value={prefs.mode}
          values={["Auto", "Light", "Dark"]}
          change={(mode) => change({ mode })}
        />
        <PreferencePicker
          title="Colours"
          icon={Paintbrush}
          value={
            <span className="colour-value">
              <Swatch palette={prefs.palette} name={prefs.name} />
              {prefs.palette}
            </span>
          }
        >
          {(_, inline) => (
            <>
              {!inline && (
                <div
                  className="sample-edition colour-preview"
                  style={readingStyle(style)}
                  data-edition={prefs.name}
                >
                  <div
                    className="reading-sample"
                    role="region"
                    aria-label="Reading preview"
                  >
                    <p>
                      The bookshop opened just as it began to rain. I went in
                      and stayed for an hour.
                    </p>
                  </div>
                </div>
              )}
              <Choice
                label="Colours"
                className="colour-list"
                value={prefs.palette}
                onChange={(palette) => change({ palette })}
                options={palettes.map((palette) => [
                  palette,
                  <>
                    <Swatch palette={palette} name={prefs.name} />
                    <span>{palette}</span>
                  </>,
                ])}
              />
            </>
          )}
        </PreferencePicker>
        <PreferencePicker title="Theme" value={prefs.name} icon={Palette}>
          {(_, inline) => (
            <>
              {!inline && (
                <div
                  className="sample-edition edition-preview"
                  style={readingStyle(style)}
                  data-edition={prefs.name}
                >
                  <ReadingSample title="An hour of rain" />
                </div>
              )}
              <div className="preference-detail theme-menu">
                <ThemeGrid
                  names={names}
                  name={prefs.name}
                  select={(name) => {
                    change({ name });
                  }}
                />
              </div>
            </>
          )}
        </PreferencePicker>
      </PreferenceGroup>
      <ReaderPreferences preferences={preferences} />
      <PreferenceGroup
        title="Library"
        caption={
          preferences.temporary &&
          "Storage is unavailable. Changes last until you refresh."
        }
      >
        <SwitchRow
          label="Continue reading"
          icon={BookOpen}
          checked={prefs.resume}
          change={(resume) => change({ resume })}
        />
        {prefs.resume && (
          <SwitchRow
            label="Show excerpts"
            icon={AlignLeft}
            checked={prefs.excerpts}
            change={(excerpts) => change({ excerpts })}
          />
        )}
        <SwitchRow
          label="Compact list"
          icon={List}
          checked={prefs.compact}
          change={(compact) => change({ compact })}
        />
      </PreferenceGroup>
      {connected && <OfflineSection />}
      {connected && <Account />}
    </SettingsFrame>
  );
}

function Swatch({ palette, name }: { palette: PaletteName; name: string }) {
  return (
    <span
      aria-hidden
      className="colour-swatch"
      data-paper={palette}
      data-edition={name}
    />
  );
}

export function ReaderPreferences({
  preferences,
}: {
  preferences: StudyPreferences;
}) {
  const { prefs, change, style, setStyle } = preferences;
  return (
    <PreferenceGroup title="Reading">
      <PreferencePicker
        title="Typography"
        value={
          (style.face === "Iowan" ? "Iowan Old Style" : style.face) +
          " · " +
          style.size +
          "px"
        }
        icon={Type}
      >
        {(_, inline) => (
          <>
            <div
              className="sample-edition"
              style={readingStyle(style)}
              data-edition={prefs.name}
            >
              <ReadingSample title={inline ? "An hour of rain" : undefined} />
            </div>
            <div className="preference-detail study-menu type-palette">
              <TypeEditor
                inline={inline}
                name={prefs.name}
                value={style}
                change={setStyle}
              />
            </div>
          </>
        )}
      </PreferencePicker>
      <SwitchRow
        label="Hide bars on scroll"
        icon={PanelTop}
        checked={prefs.autoHide}
        change={(autoHide) => change({ autoHide })}
      />
    </PreferenceGroup>
  );
}

function OfflineSection() {
  const session = useSession();
  const articles = useArticles();
  const offline = useOffline();
  const missing = offline.total - offline.kept;
  useEffect(() => {
    if (!offline.running) void countKept(session, articles);
  }, [session, articles, offline.running]);
  return (
    <PreferenceGroup
      title="Offline"
      caption="Article text downloads after each sync. Images need an internet connection."
    >
      <div className="offline">
        <PreferenceIcon icon={CloudDownload} />
        <div className="offline-status">
          <strong>
            {offline.kept.toLocaleString()} of {offline.total.toLocaleString()}
          </strong>{" "}
          {offline.total === 1 ? "text" : "texts"} on this device
          {offline.bytes > 0 && <span> · {megabytes(offline.bytes)}</span>}
          {offline.failed > 0 && (
            <span> · {offline.failed} could not download</span>
          )}
        </div>
        {(offline.running || missing > 0) && (
          <progress
            max={offline.total || 1}
            value={offline.kept}
            aria-label="Texts on this device"
          />
        )}
        <div className="row-actions">
          {!offline.running && !missing ? (
            <button
              type="button"
              disabled
              className="download-ready"
              aria-label="All text is on this device"
            >
              {offline.total ? "Ready offline" : "No saved articles"}
            </button>
          ) : offline.running ? (
            <button type="button" className="button" onClick={stopDownload}>
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="button primary"
              onClick={() => void downloadAll(session, articles)}
            >
              {`Download ${missing.toLocaleString()} ${missing === 1 ? "text" : "texts"}`}
            </button>
          )}
        </div>
      </div>
    </PreferenceGroup>
  );
}

const megabytes = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} kB`
    : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
