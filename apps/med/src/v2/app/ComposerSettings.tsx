import { Popover } from "@base-ui/react/popover";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useId, useRef, useState } from "react";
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

// A phone keeps one target. Show the model and effort at a glance, and
// keep an explicit permission choice visible, especially elevated access.
function SettingsPanel({ settings, compact }: { settings: ComposerSettings; compact: boolean }) {
  const theme = useScopeTheme();
  const { model, effort, mode, more } = settings;
  const title = compact ? "Agent settings" : "More agent settings";
  const timing =
    effort?.applies === "live" ? "Live" : effort?.applies === "next" ? "Next turn" : undefined;
  const modelName = nameOf(model);
  const modeName = nameOf(mode);
  const effortName = nameOf(effort);
  const summary = [modelName, effortName, timing, modeName].filter(Boolean).join(", ");
  const caution = !!current(mode)?.confirm;
  // An explicit mode takes precedence on the smallest screens. A broader
  // permission always shows in full, in the warning colour.
  const showMode = !!modeName && (!modelName || caution || mode?.value !== "default");
  const prefix = showMode && effortName && !caution ? modelName : undefined;
  const primary = showMode ? modeName : modelName || effortName || title;
  const secondary = modelName || modeName ? effortName || (showMode && modelName) : undefined;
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
                <span {...stylex.props(styles.primary)}>
                  {prefix && <span {...stylex.props(text.truncate, styles.prefix)}>{prefix}</span>}
                  <span {...stylex.props(styles.value, text.truncate, caution && styles.caution)}>
                    {prefix && <span {...stylex.props(styles.prefix)}> · </span>}
                    {primary}
                  </span>
                </span>
                {(secondary || timing) && (
                  <span {...stylex.props(styles.secondary)}>
                    {secondary && <span {...stylex.props(text.truncate)}>{secondary}</span>}
                    {timing && (
                      <span {...stylex.props(styles.timing)}>
                        {secondary && " · "}
                        {effort?.applies === "live" ? (
                          "Live"
                        ) : (
                          <>
                            Next<span {...stylex.props(styles.unit)}> turn</span>
                          </>
                        )}
                      </span>
                    )}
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
              {compact && mode && <SettingMenu field {...settings} setting={mode} />}
              {compact && (model || effort) && <ComposerModel field inThread {...settings} />}
              {more.map((setting) => (
                <SettingMenu key={setting.id} field {...settings} setting={setting} />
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

// Render only the controls in use. Hiding the others with CSS would
// leave their menus in the document after a resize hides the trigger.
export function AgentBar({ settings }: { settings: ComposerSettings }) {
  const { model, effort, mode, more, confirm } = settings;
  const [compact, setCompact] = useState(false);
  const moveFocus = useRef(false);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      const card = node?.closest<HTMLElement>('[data-slot="token-input"]');
      if (!node || !card) return;
      if (moveFocus.current) {
        moveFocus.current = false;
        const target =
          node.querySelector<HTMLElement>("button:enabled") ?? card.querySelector("textarea");
        target?.focus({ preventScroll: true });
      }
      const coarse = matchMedia("(pointer: coarse)");
      // Measure the whole card once at mount, then only on resize. A turn
      // adding Stop or an effort notice must not change the layout.
      const measure = () => {
        const width = card.clientWidth;
        if (!width) return;
        // At 40px apiece the five touch controls need 60px more room.
        const next = width <= (coarse.matches ? 628 : 568);
        if (next === compact) return;
        moveFocus.current =
          node.contains(document.activeElement) || !!node.querySelector('[aria-expanded="true"]');
        setCompact(next);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(card);
      coarse.addEventListener("change", measure);
      return () => {
        observer.disconnect();
        coarse.removeEventListener("change", measure);
      };
    },
    [compact],
  );
  if (!model && !effort && !mode && !more.length) return null;
  return (
    <>
      <div ref={attach} {...stylex.props(styles.bar)}>
        {compact ? (
          <SettingsPanel settings={settings} compact />
        ) : (
          <>
            {/* Status follows the effort. Its arrival or expiry must never
              move the permissions target under the pointer. */}
            {mode && (
              <div {...stylex.props(styles.mode, !!current(mode)?.confirm && styles.caution)}>
                <SettingMenu {...settings} setting={mode} />
              </div>
            )}
            {(model || effort) && (
              <div {...stylex.props(styles.model)}>
                <ComposerModel inThread {...settings} />
              </div>
            )}
            {more.length > 0 && <SettingsPanel settings={settings} compact={false} />}
          </>
        )}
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

const touch = "@media (pointer: coarse)";
// At this width the five 40px buttons leave under 112px for settings.
const smallTools = "@container (max-width: 312px)";
const sheetInset = "6px";
const styles = stylex.create({
  bar: {
    display: "flex",
    minWidth: 0,
    flex: "1",
    alignItems: "center",
    gap: 2,
  },
  model: { display: "flex", minWidth: 0, maxWidth: 248 },
  mode: { display: "flex", minWidth: 0, flexShrink: 0, maxWidth: 160, borderRadius: radius.pill },
  caution: { backgroundColor: tokens.warningSoft },
  summary: {
    height: { default: 34, [touch]: 40 },
    minWidth: 0,
    maxWidth: "100%",
    paddingInline: { default: 5, [smallTools]: 2 },
    justifyContent: "flex-start",
    gap: 3,
  },
  caret: { display: { default: "inline-flex", [smallTools]: "none" } },
  summaryText: {
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    lineHeight: 1.22,
  },
  prefix: {
    display: { default: "inline", "@container (max-width: 320px)": "none" },
    whiteSpace: "pre",
  },
  value: { flexShrink: 0, maxWidth: "100%" },
  primary: {
    display: "flex",
    minWidth: 0,
    maxWidth: "100%",
    fontSize: 12,
    fontWeight: 500,
    color: tokens.muted,
  },
  // Keep the timing visible even when the effort name needs to truncate.
  secondary: {
    display: "flex",
    maxWidth: "100%",
    fontSize: 11,
    color: tokens.faint,
    letterSpacing: { default: "normal", "@container (max-width: 340px)": "-0.015em" },
  },
  timing: { whiteSpace: "pre", flexShrink: 0 },
  unit: {
    display: {
      default: "inline",
      [touch]: { default: "inline", "@container (max-width: 340px)": "none" },
    },
  },
  positioner: { zIndex: 85, outline: "none" },
  popup: { outline: "none", maxWidth: "calc(100vw - 16px)" },
  sheet: {
    width: "min(260px, calc(100vw - 16px))",
    maxHeight: "min(340px,var(--available-height))",
    overflowY: "auto",
    boxSizing: "border-box",
    padding: sheetInset,
    "--med-setting-radius": `calc(${radius.md} - ${sheetInset})`,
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
