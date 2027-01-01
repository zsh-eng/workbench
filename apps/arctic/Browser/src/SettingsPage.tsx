import { useEffect, type ReactNode } from "react";
import { countKept, downloadAll, stopDownload, useOffline } from "./offline";
import { updateSettings, useSettings, type Settings } from "./settings";
import { useArticles, useSession } from "./state";
import {
  Choice,
  PreferenceGroup,
  PreferenceIcon,
  ModePicker,
  PreferencePicker,
} from "./Preferences";
import { ReaderPreferences } from "./typography/ShelfSettings";
import { useStudyPreferences } from "./typography/Study";
import {
  Palette,
  LayoutGrid,
  List,
  PanelsTopLeft,
  CloudDownload,
} from "lucide-react";
import { PageBar, usePageTitle } from "./ui";

import "./typography/shelf.css";
export function Component() {
  const preferences = useStudyPreferences();
  const settings = useSettings();
  usePageTitle("Settings");
  return (
    <>
      <PageBar title="Settings" back="/library" />
      <main className="preferences">
        <PreferenceGroup title="Appearance">
          <ModePicker
            value={settings.appearance}
            values={["system", "light", "dark"]}
            change={(appearance) => updateSettings({ appearance })}
          />
          <PreferencePicker
            title="Theme"
            value={settings.theme[0]!.toUpperCase() + settings.theme.slice(1)}
            icon={Palette}
          >
            {() => (
              <Field key="theme" label="Theme">
                <Choice
                  label="Theme"
                  value={settings.theme}
                  className="swatches"
                  options={[
                    [
                      "arctic",
                      <Swatch key="arctic" theme="arctic" label="Arctic" />,
                    ],
                    [
                      "flexoki",
                      <Swatch key="flexoki" theme="flexoki" label="Flexoki" />,
                    ],
                    [
                      "night",
                      <Swatch key="night" theme="night" label="Night" />,
                    ],
                  ]}
                  onChange={(theme) => updateSettings({ theme })}
                />
              </Field>
            )}
          </PreferencePicker>
        </PreferenceGroup>
        <ReaderPreferences preferences={preferences} />
        <PreferenceGroup
          title="Library"
          caption={
            <span className="layout-hint">
              On wide screens, Cards uses the list layout.
            </span>
          }
        >
          <PreferencePicker
            title="Layout"
            icon={LayoutGrid}
            value={settings.layout[0]!.toUpperCase() + settings.layout.slice(1)}
          >
            {() => (
              <Field label="Layout">
                <Choice
                  label="Layout"
                  value={settings.layout}
                  options={[
                    [
                      "magazine",
                      <>
                        <PanelsTopLeft size={15} aria-hidden />
                        Magazine
                      </>,
                    ],
                    [
                      "cards",
                      <>
                        <LayoutGrid size={15} aria-hidden />
                        Cards
                      </>,
                    ],
                    [
                      "list",
                      <>
                        <List size={15} aria-hidden />
                        List
                      </>,
                    ],
                  ]}
                  onChange={(layout) => updateSettings({ layout })}
                />
              </Field>
            )}
          </PreferencePicker>
        </PreferenceGroup>
        <OfflineSection />
      </main>
    </>
  );
}

/** A theme's day and night palettes, side by side. */
function Swatch({ theme, label }: { theme: Settings["theme"]; label: string }) {
  return (
    <>
      <span className="swatch" data-swatch={theme} aria-hidden>
        <span>Aa</span>
        <span>Aa</span>
      </span>
      {label}
    </>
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
    </div>
  );
}
