import { useEffect, type ReactNode } from "react";
import { countKept, downloadAll, stopDownload, useOffline } from "./offline";
import {
  FONTS,
  SIZES,
  updateSettings,
  useSettings,
  type Settings,
} from "./settings";
import { useArticles, useSession } from "./state";
import {
  Choice,
  PreferenceGroup,
  PreferenceIcon,
  ModePicker,
  PreferencePicker,
  ReadingSample,
  SwitchRow,
} from "./Preferences";
export { Choice } from "./Preferences";
import {
  PanelTop,
  Palette,
  Type,
  Monitor,
  Sun,
  Moon,
  LayoutGrid,
  List,
  PanelsTopLeft,
  Minus,
  Plus,
  CloudDownload,
} from "lucide-react";
import { PageBar, usePageTitle } from "./ui";

export function SettingsPage() {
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
            {() => <TextControls fields={["theme"]} />}
          </PreferencePicker>
        </PreferenceGroup>
        <PreferenceGroup title="Reading">
          <PreferencePicker
            title="Typography"
            value={FONTS[settings.font].label + " · " + settings.size + "px"}
            icon={Type}
          >
            {() => (
              <>
                <ReadingSample />
                <ReadingControls />
              </>
            )}
          </PreferencePicker>
          <SwitchRow
            label="Hide bars on scroll"
            icon={PanelTop}
            checked={settings.autoHide}
            change={(autoHide) => updateSettings({ autoHide })}
          />
        </PreferenceGroup>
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

export function AppearanceControls() {
  return <TextControls fields={["appearance", "theme"]} />;
}

export function ReadingControls() {
  return (
    <TextControls fields={["font", "size", "spacing", "width", "align"]} />
  );
}

type TextField =
  | "font"
  | "size"
  | "spacing"
  | "width"
  | "align"
  | "appearance"
  | "theme";

/** Reading and appearance settings, in the order a surface needs them. */
export function TextControls({ fields }: { fields: TextField[] }) {
  const settings = useSettings();
  const step = (by: number) =>
    updateSettings({
      size: Math.min(SIZES.max, Math.max(SIZES.min, settings.size + by)),
    });
  const render: Record<TextField, () => ReactNode> = {
    font: () => (
      <Field key="font" label="Font">
        <Choice
          label="Font"
          value={settings.font}
          className="fonts"
          options={(Object.keys(FONTS) as Settings["font"][]).map((font) => [
            font,
            <>
              <span
                className="glyph"
                aria-hidden
                style={{ fontFamily: FONTS[font].stack }}
              >
                Ag
              </span>
              {FONTS[font].label}
            </>,
          ])}
          onChange={(font) => updateSettings({ font })}
        />
      </Field>
    ),
    size: () => (
      <Field key="size" label="Text size">
        <div className="stepper">
          <button
            type="button"
            aria-label="Smaller text"
            disabled={settings.size <= SIZES.min}
            onClick={() => step(-1)}
          >
            <Minus size={16} />
          </button>
          <output aria-live="polite">{settings.size}</output>
          <button
            type="button"
            aria-label="Larger text"
            disabled={settings.size >= SIZES.max}
            onClick={() => step(1)}
          >
            <Plus size={16} />
          </button>
        </div>
      </Field>
    ),
    spacing: () => (
      <Field key="spacing" label="Line spacing">
        <Choice
          label="Line spacing"
          value={settings.spacing}
          options={[
            ["tight", "Tight"],
            ["normal", "Normal"],
            ["loose", "Loose"],
          ]}
          onChange={(spacing) => updateSettings({ spacing })}
        />
      </Field>
    ),
    width: () => (
      <Field key="width" label="Width">
        <Choice
          label="Width"
          value={settings.width}
          options={[
            ["narrow", "Narrow"],
            ["normal", "Normal"],
            ["wide", "Wide"],
          ]}
          onChange={(width) => updateSettings({ width })}
        />
      </Field>
    ),
    align: () => (
      <Field key="align" label="Alignment">
        <Choice
          label="Alignment"
          value={settings.align}
          options={[
            ["left", "Left"],
            ["justify", "Justified"],
          ]}
          onChange={(align) => updateSettings({ align })}
        />
      </Field>
    ),
    appearance: () => (
      <Field key="appearance" label="Mode">
        <Choice
          label="Appearance"
          value={settings.appearance}
          options={[
            [
              "system",
              <>
                <Monitor size={15} aria-hidden />
                System
              </>,
            ],
            [
              "light",
              <>
                <Sun size={15} aria-hidden />
                Light
              </>,
            ],
            [
              "dark",
              <>
                <Moon size={15} aria-hidden />
                Dark
              </>,
            ],
          ]}
          onChange={(appearance) => updateSettings({ appearance })}
        />
      </Field>
    ),
    theme: () => (
      <Field key="theme" label="Theme">
        <Choice
          label="Theme"
          value={settings.theme}
          className="swatches"
          options={[
            ["arctic", <Swatch key="arctic" theme="arctic" label="Arctic" />],
            [
              "flexoki",
              <Swatch key="flexoki" theme="flexoki" label="Flexoki" />,
            ],
            ["night", <Swatch key="night" theme="night" label="Night" />],
          ]}
          onChange={(theme) => updateSettings({ theme })}
        />
      </Field>
    ),
  };
  return <>{fields.map((field) => render[field]())}</>;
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
