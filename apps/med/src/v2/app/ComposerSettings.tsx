import { Popover } from "@base-ui/react/popover";
import * as stylex from "@stylexjs/stylex";
import { useId } from "react";
import type { OwnedSetting } from "@/shared/owned-session";
import { ComposerModel, SettingMenu } from "@/v2/app/ComposerModel";
import type { ComposerSettings } from "@/v2/app/use-composer-settings";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ThemeScope, useScopeTheme } from "@/v2/theme/ThemeScope";
import { tokens, radius } from "@/v2/theme/tokens.stylex";

const current = (setting?: OwnedSetting) => setting?.options.find((o) => o.value === setting.value);
const nameOf = (setting?: OwnedSetting) => current(setting)?.name;

function show(node: HTMLDialogElement | null) {
  if (!node) return;
  const editor = node.closest('[data-slot="token-input"]')?.querySelector("textarea");
  node.showModal();
  return () => {
    node.close();
    requestAnimationFrame(() => {
      if (
        document.activeElement === document.body &&
        editor?.isConnected &&
        editor.checkVisibility()
      )
        editor.focus({ preventScroll: true });
    });
  };
}

function ConfirmMode({ confirm }: { confirm: NonNullable<ComposerSettings["confirm"]> }) {
  const id = useId();
  return (
    <dialog
      ref={show}
      aria-label={`Use ${confirm.option.name}?`}
      aria-describedby={id}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          confirm.cancel();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        confirm.cancel();
      }}
      {...stylex.props(styles.confirm)}
    >
      <strong>Use {confirm.option.name}?</strong>
      <p id={id} {...stylex.props(styles.question)}>
        {confirm.option.confirm}
      </p>
      <div {...stylex.props(styles.actions)}>
        <Button onClick={confirm.cancel}>Cancel</Button>
        <Button variant="danger" onClick={confirm.accept}>
          Use {confirm.option.name}
        </Button>
      </div>
    </dialog>
  );
}

// On a phone one target shows the active mode and opens the same settings.
// The number of settings never adds another row under the editor.
function SettingsPanel({ settings, compact }: { settings: ComposerSettings; compact: boolean }) {
  const theme = useScopeTheme();
  const { model, effort, mode, more } = settings;
  const summary = [nameOf(model), nameOf(effort), nameOf(mode)].filter(Boolean).join(", ");
  const title = compact ? "Agent settings" : "More agent settings";
  const menus = compact && mode ? [mode, ...more] : more;
  const applies = effort?.applies;
  // Unmount both menu layers before the warning takes focus. Escape
  // must dismiss the warning itself, even on a small screen.
  if (settings.confirm) return null;
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={title}
        aria-description={summary}
        render={
          compact ? (
            <Button variant="ghost" title={summary || title} xstyle={styles.summary}>
              <span {...stylex.props(styles.summaryText)}>
                <span
                  {...stylex.props(
                    styles.modeName,
                    text.truncate,
                    !!current(mode)?.confirm && styles.caution,
                  )}
                >
                  {nameOf(mode) || nameOf(model) || nameOf(effort) || title}
                </span>
                {mode && (effort || model) && (
                  <span {...stylex.props(styles.secondary, text.truncate)}>
                    {applies === "next"
                      ? "Next turn"
                      : applies === "live"
                        ? "Live"
                        : nameOf(effort) || nameOf(model)}
                  </span>
                )}
              </span>
              <V2Icon name="chevron" size={12} xstyle={styles.caret} />
            </Button>
          ) : (
            <IconButton aria-label={title} shape="pill">
              <V2Icon name="more" size={14} />
            </IconButton>
          )
        }
      />
      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="center"
          sideOffset={6}
          {...stylex.props(styles.positioner)}
        >
          <Popover.Popup aria-label={title} {...stylex.props(styles.popup)}>
            <ThemeScope theme={theme} xstyle={styles.sheet}>
              {compact && (model || effort) && <ComposerModel inThread {...settings} />}
              {menus.map((setting) => (
                <SettingMenu key={setting.id} {...settings} setting={setting} />
              ))}
              {compact && effort?.applies && (
                <span role="status" {...stylex.props(styles.reason)}>
                  {effort.applies === "live"
                    ? "Applies to this turn and the next."
                    : `${effort.notice ?? ""} Applies next turn.`}
                </span>
              )}
            </ThemeScope>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function AgentBar({ settings }: { settings: ComposerSettings }) {
  const { model, effort, mode, more, confirm } = settings;
  if (!model && !effort && !mode && !more.length) return null;
  return (
    <>
      <div {...stylex.props(styles.wide)}>
        {(model || effort) && (
          <div {...stylex.props(styles.model)}>
            <ComposerModel inThread {...settings} />
          </div>
        )}
        {mode && (
          <div {...stylex.props(styles.mode, !!current(mode)?.confirm && styles.caution)}>
            <SettingMenu {...settings} setting={mode} />
          </div>
        )}
        {more.length > 0 && <SettingsPanel settings={settings} compact={false} />}
      </div>
      <div {...stylex.props(styles.compact)}>
        <SettingsPanel settings={settings} compact />
      </div>
      {confirm && <ConfirmMode confirm={confirm} />}
    </>
  );
}

export function SettingProblem({ settings }: { settings: ComposerSettings }) {
  if (!settings.problem) return null;
  return (
    <div role="alert" {...stylex.props(styles.error)}>
      <span>{settings.problem}</span>
      {settings.retry ? (
        <Button variant="ghost" onClick={settings.retry}>
          Retry
        </Button>
      ) : (
        <IconButton aria-label="Dismiss setting error" onClick={settings.clear}>
          <V2Icon name="x" size={12} />
        </IconButton>
      )}
    </div>
  );
}

const narrow = "@container (max-width: 484px)";
const touch = "@media (pointer: coarse)";
const styles = stylex.create({
  wide: {
    display: { default: "flex", [narrow]: "none" },
    minWidth: 0,
    flex: "1",
    alignItems: "center",
    gap: 2,
  },
  compact: {
    display: { default: "none", [narrow]: "flex" },
    minWidth: 0,
    flex: "1",
    alignItems: "center",
  },
  model: { display: "flex", minWidth: 0, flex: "1", maxWidth: 210 },
  mode: { display: "flex", minWidth: 0, flexShrink: 1, maxWidth: 152, borderRadius: radius.pill },
  caution: { backgroundColor: tokens.warningSoft },
  summary: {
    height: { default: 34, [touch]: 40 },
    minWidth: 0,
    maxWidth: "100%",
    paddingInline: { default: 5, "@container (max-width: 270px)": 2 },
    justifyContent: "flex-start",
    gap: 3,
  },
  caret: { display: { default: "inline-flex", "@container (max-width: 270px)": "none" } },
  summaryText: {
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    lineHeight: 1.22,
  },
  modeName: { maxWidth: "100%", fontSize: 12, fontWeight: 500, color: tokens.muted },
  secondary: { maxWidth: "100%", fontSize: 11, color: tokens.faint },
  positioner: { zIndex: 85, outline: "none" },
  popup: { outline: "none", maxWidth: "calc(100vw - 16px)" },
  sheet: {
    minWidth: 208,
    maxWidth: 270,
    maxHeight: "min(340px,var(--available-height))",
    overflowY: "auto",
    boxSizing: "border-box",
    padding: 6,
    backgroundColor: tokens.menu,
    borderRadius: radius.md,
    boxShadow: tokens.shadowPop,
    display: "flex",
    flexDirection: "column",
    gap: 3,
    alignItems: "flex-start",
  },
  reason: { fontSize: 12, color: tokens.muted, padding: 8, overflowWrap: "anywhere" },
  confirm: {
    margin: "auto",
    padding: 18,
    width: 352,
    maxWidth: "calc(100vw - 36px)",
    maxHeight: "80dvh",
    overflowY: "auto",
    boxSizing: "border-box",
    backgroundColor: tokens.menu,
    color: tokens.text,
    boxShadow: tokens.shadowPop,
    borderWidth: 0,
    borderRadius: radius.xl,
    fontSize: 15,
    overflowWrap: "anywhere",
  },
  question: { fontSize: 13, lineHeight: 1.55, marginBlock: 12, color: tokens.muted },
  actions: { display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" },
  error: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    color: tokens.warning,
    fontSize: 12,
    overflowWrap: "anywhere",
  },
});
