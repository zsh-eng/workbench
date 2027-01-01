import * as stylex from "@stylexjs/stylex";
import { AgentSettings } from "@/v2/app/pages/settings/AgentSettings";
import { GrafanaSettings } from "@/v2/app/pages/settings/GrafanaSettings";
import { OpenInSettings } from "@/v2/app/pages/settings/OpenInSettings";
import { useLoginItem } from "@/v2/app/use-settings-page";
import { Button } from "@/v2/primitives/controls";
import { Page, PageHeading } from "@/v2/primitives/Page";
import {
  Select,
  SettingsSection,
  SettingsRow,
  Switch,
} from "@/v2/primitives/settings/SettingsParts";
import { spokenKeys } from "@/v2/theme/keys";
import { V2Icon } from "@/v2/theme/icons";
import { ThemeScope } from "@/v2/theme/ThemeScope";
import { themes, type ThemeChoice } from "@/v2/app/use-theme-mode";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { useDocumentTitle } from "@/web/data/document-title";
import { useSettingsFile, type SettingsFile } from "@/web/data/settings-file";
import { CODE_SIZES, useViewSetting, viewSettings } from "@/web/data/view-settings";

interface SettingsPageProps {
  theme: ThemeChoice;
  onThemeChange: (theme: ThemeChoice) => void;
  onOpenSources?: () => void;
}

/**
 * Settings, as classic Med's page: the title, each section's heading, and
 * each row's words share one left edge; a row's control is at its right.
 * Every setting but the window's theme is a key of Med's settings file, so an
 * agent can change it, and a saved change shows at once.
 */
export function SettingsPage({ theme, onThemeChange, onOpenSources }: SettingsPageProps) {
  useDocumentTitle("Settings", 3);
  const file = useSettingsFile();
  return (
    <Page label="Settings">
      <PageHeading
        title="Settings"
        lead="Agents can change settings in Med’s settings file. Saved changes apply immediately."
      />
      <Appearance theme={theme} onThemeChange={onThemeChange} />
      <Code />
      <Files />
      <Sources onOpenSources={onOpenSources} />
      {/* File-backed controls arrive together without moving the rows above. */}
      {file && <OpenInSettings file={file} />}
      {file && <AgentSettings file={file} />}
      {file && <GrafanaSettings file={file} />}
      {file && <FileSection file={file} />}
    </Page>
  );
}

function Appearance({ theme, onThemeChange }: SettingsPageProps) {
  return (
    <SettingsSection
      title="Appearance"
      note="Follow your device’s appearance or choose a theme for this browser."
    >
      <SettingsRow label="Interface theme" block>
        <div role="radiogroup" aria-label="Interface theme" {...stylex.props(styles.modes)}>
          {themes.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={theme === value}
              onClick={() => onThemeChange(value)}
              {...stylex.props(styles.mode, theme === value && styles.modeOn)}
            >
              <span
                aria-hidden="true"
                {...stylex.props(styles.swatch, theme === value && styles.swatchOn)}
              >
                {(value === "system" ? (["light", "dark"] as const) : [value]).map((mode) => (
                  <ThemeScope
                    key={mode}
                    theme={mode}
                    xstyle={[
                      styles.swatchWindow,
                      value === "system" && mode === "dark" && styles.half,
                    ]}
                  >
                    <span {...stylex.props(styles.swatchCard)}>
                      <span {...stylex.props(styles.swatchLine, styles.swatchAccent)} />
                      <span {...stylex.props(styles.swatchLine, styles.swatchText)} />
                      <span {...stylex.props(styles.swatchLine, styles.swatchShort)} />
                    </span>
                  </ThemeScope>
                ))}
              </span>
              <span {...stylex.props(styles.modeLabel)}>
                {theme === value && <V2Icon name="check" size={12} />}
                {label}
              </span>
            </button>
          ))}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}

/** How classic Med's diffs and files show code. */
function Code() {
  const layout = useViewSetting(viewSettings.diffLayout);
  const wrap = useViewSetting(viewSettings.wrap);
  const comments = useViewSetting(viewSettings.comments);
  const size = useViewSetting(viewSettings.codeSize);
  return (
    <SettingsSection title="Code" note="How diffs and files show code.">
      <SettingsRow label="Diff layout" note="Split needs a review at least 760 pixels wide.">
        <Select
          label="Diff layout"
          value={layout}
          choices={[
            { value: "split", label: "Split" },
            { value: "unified", label: "Unified" },
          ]}
          onChange={(value) => viewSettings.diffLayout.set(value)}
        />
      </SettingsRow>
      <SettingsRow label="Wrap long lines" note="Otherwise long lines scroll sideways.">
        <Switch
          label="Wrap long lines"
          on={wrap === "on"}
          onToggle={() => viewSettings.wrap.set(wrap === "on" ? "off" : "on")}
        />
      </SettingsRow>
      <SettingsRow
        label="Comments in the diff"
        note="Writing or opening a comment shows them again."
      >
        <Switch
          label="Comments in the diff"
          on={comments === "shown"}
          onToggle={() => viewSettings.comments.set(comments === "shown" ? "hidden" : "shown")}
        />
      </SettingsRow>
      <SettingsRow label="Text size" note="Of code in diffs and files.">
        <Select
          label="Text size"
          value={size}
          choices={CODE_SIZES.map((value) => ({ value, label: `${value} px` }))}
          onChange={(value) => viewSettings.codeSize.set(value)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/** A setting of two words, `on` and `off`, as a switch. */
function OnOff({
  label,
  note,
  setting,
}: {
  label: string;
  note: string;
  setting: typeof viewSettings.vim;
}) {
  const value = useViewSetting(setting);
  return (
    <SettingsRow label={label} note={note}>
      <Switch
        label={label}
        on={value === "on"}
        onToggle={() => setting.set(value === "on" ? "off" : "on")}
      />
    </SettingsRow>
  );
}

function Files() {
  const followUp = useViewSetting(viewSettings.followUp);
  return (
    <SettingsSection
      title="Files and sessions"
      note="Editing files, finding them, and messages to an agent."
    >
      <OnOff label="Vim keys" note="In files you open." setting={viewSettings.vim} />
      <OnOff
        label="Blame on the cursor's line"
        note="Its author, age, and commit, after the line."
        setting={viewSettings.lineBlame}
      />
      <OnOff
        label="Preview in Find file"
        note="The chosen file beside the results."
        setting={viewSettings.filePreview}
      />
      <SettingsRow
        label="A message while the agent works"
        note={`Enter or ${spokenKeys("Mod+Enter")} uses this choice. ${spokenKeys("Mod+Shift+Enter")} uses the other when the agent supports it.`}
      >
        <Select
          label="A message while the agent works"
          value={followUp}
          choices={[
            { value: "now", label: "Send at its next step" },
            { value: "queue", label: "Queue for the turn's end" },
          ]}
          onChange={(value) => viewSettings.followUp.set(value)}
        />
      </SettingsRow>
      <OnOff
        label="Send a new comment at once"
        note="To the agent that Med runs; otherwise it waits in the message box. The box under a comment has it too."
        setting={viewSettings.commentsSendNow}
      />
    </SettingsSection>
  );
}

function Sources({ onOpenSources }: { onOpenSources?: () => void }) {
  const pull = useViewSetting(viewSettings.pullBase);
  const { login, error, set } = useLoginItem();
  return (
    <SettingsSection title="Sources" note="The repositories and folders that Med shows.">
      <SettingsRow label="Repositories and folders">
        {onOpenSources ? (
          <Button variant="ghost" pill onClick={onOpenSources} xstyle={styles.link}>
            Open Sources
          </Button>
        ) : (
          <a href="/sources" {...stylex.props(styles.link)}>
            Open Sources
          </a>
        )}
      </SettingsRow>
      <SettingsRow
        label="Pull base branches"
        note="Every 15 minutes, each repository's main branch moves up to its remote's, where nothing of yours would change."
      >
        <Switch
          label="Pull base branches"
          on={pull === "on"}
          onToggle={() => viewSettings.pullBase.set(pull === "on" ? "off" : "on")}
        />
      </SettingsRow>
      {login?.available && (
        <SettingsRow
          label="Open at login"
          note={error || "Review links keep working after a restart."}
        >
          <Switch label="Open at login" on={login.enabled} onToggle={() => set(!login.enabled)} />
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

/** The settings file, which an agent can edit: its path, and what it holds. */
function FileSection({ file }: { file: SettingsFile }) {
  return (
    <SettingsSection
      title="Settings file"
      note={
        <>
          What <code {...stylex.props(styles.path)}>{file.path}</code> holds now. Keys left out keep
          their defaults.
        </>
      }
    >
      <div {...stylex.props(styles.file)}>
        {file.error && (
          <p role="alert" {...stylex.props(styles.fileError)}>
            {file.error}
          </p>
        )}
        <pre {...stylex.props(styles.fileText)}>{JSON.stringify(file.settings, null, 2)}</pre>
      </div>
    </SettingsSection>
  );
}

const styles = stylex.create({
  modes: { display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 },
  mode: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    padding: 0,
    borderWidth: 0,
    borderRadius: "11.2px",
    backgroundColor: "transparent",
    color: tokens.muted,
    fontFamily: font.ui,
    textAlign: "start",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 3,
  },
  modeOn: { color: tokens.text },
  modeLabel: { display: "flex", alignItems: "center", gap: 5, paddingInline: 2, fontSize: 12.5 },
  // The frame is in the page's theme: its hairline, or the chosen one's ring.
  swatch: {
    position: "relative",
    display: "block",
    height: 84,
    overflow: "hidden",
    borderRadius: "11.2px",
    boxShadow: `0 0 0 1px ${tokens.line}`,
  },
  swatchOn: { boxShadow: `0 0 0 2px ${tokens.accent}` },
  // A small window in the theme it shows: its panel, and its canvas as a card with lines of type.
  half: { clipPath: "inset(0 0 0 50%)" },
  swatchWindow: {
    position: "absolute",
    inset: 0,
    display: "block",
    paddingTop: 14,
    paddingLeft: 16,
    backgroundColor: tokens.panel,
  },
  swatchCard: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    height: "100%",
    paddingTop: 12,
    paddingLeft: 12,
    borderTopLeftRadius: 6,
    backgroundColor: tokens.canvas,
  },
  swatchLine: { display: "block", width: "70%", height: 5, borderRadius: 3 },
  swatchAccent: { backgroundColor: tokens.accent, opacity: 0.9 },
  swatchText: { backgroundColor: tokens.text, opacity: 0.35 },
  swatchShort: { width: "45%", backgroundColor: tokens.text, opacity: 0.2 },
  link: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    height: 30,
    paddingInline: 10,
    borderRadius: radius.pill,
    backgroundColor: { default: tokens.fill, ":hover": tokens.fillStrong },
    color: tokens.text,
    fontSize: 13,
    textDecoration: "none",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  path: { fontFamily: font.mono, fontSize: 12.5, color: tokens.text, wordBreak: "break-all" },
  file: { borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.line },
  fileError: { margin: 0, paddingTop: 14, color: tokens.red, fontSize: 13 },
  fileText: {
    margin: 0,
    paddingBlock: 14,
    color: tokens.text,
    fontFamily: font.mono,
    fontSize: 12.5,
    lineHeight: 1.6,
    overflowX: "auto",
  },
});
