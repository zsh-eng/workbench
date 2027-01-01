import * as stylex from "@stylexjs/stylex";
import type { OwnedSetting } from "@/shared/owned-session";
import { tokens, radius } from "@/v2/theme/tokens.stylex";
import { ModelPicker } from "@/web/components/ModelPicker";
import { ChoiceSelect } from "@/web/components/Controls";
import { optionChoice } from "@/web/data/owned-session";

export type SettingPick = (setting: OwnedSetting, value: string) => void;
type Control = {
  field?: boolean;
  onChoose: SettingPick;
  pending?: string;
  disabled(setting: OwnedSetting): boolean;
};

export function SettingMenu({
  setting,
  field,
  onChoose,
  disabled,
  pending,
}: Control & { setting: OwnedSetting }) {
  return (
    <ChoiceSelect
      label={setting.name}
      alwaysOpenMenu
      value={setting.value}
      choices={setting.options.map(optionChoice)}
      side="top"
      align="start"
      trigger={[styles.picker, field && styles.field]}
      disabled={!!pending || disabled(setting)}
      onChange={(value) => onChoose(setting, value)}
    />
  );
}

/** The picker is shared with Classic. Model and effort have separate
 * locks. Some providers offer one without the other. */
export function ComposerModel({
  model,
  effort,
  onChoose,
  disabled,
  pending,
  inThread,
  field = !inThread,
}: Control & { model?: OwnedSetting; effort?: OwnedSetting; inThread?: boolean }) {
  if (!model?.options.length)
    return effort?.options.length ? (
      <SettingMenu
        field={field}
        pending={pending}
        setting={effort}
        onChoose={onChoose}
        disabled={disabled}
      />
    ) : null;
  const locked = disabled(model);
  return (
    <ModelPicker
      label={model.name}
      models={model.options.map((option) => ({
        value: option.value,
        name: optionChoice(option).label,
        group: option.group,
      }))}
      model={model.value}
      onModel={(value) => onChoose(model, value)}
      levels={
        effort && effort.options.length > 1
          ? {
              label: effort.name,
              value: effort.value,
              options: effort.options.map((option) => ({
                value: option.value,
                name: optionChoice(option).label,
              })),
              onChange: (value) => onChoose(effort, value),
              disabled: !!pending || disabled(effort),
            }
          : undefined
      }
      side="top"
      align="start"
      compact={field}
      disabled={locked && (!effort || disabled(effort))}
      modelsDisabled={locked || !!pending}
      timing={
        effort?.applies === "live"
          ? { label: "Live", detail: "Applies to this turn and future turns." }
          : effort?.applies === "next"
            ? {
                label: "Next turn",
                detail: [effort.notice, "Applies next turn."].filter(Boolean).join(" "),
              }
            : effort?.idleOnly && disabled(effort)
              ? { label: "", detail: "Effort is available between turns." }
              : inThread && effort && effort.options.length > 1
                ? { label: "", detail: "Reasoning effort" }
                : undefined
      }
      trigger={[styles.picker, field && styles.field]}
    />
  );
}

const styles = stylex.create({
  field: {
    borderRadius: `var(--med-setting-radius, ${radius.pill})`,
    width: "100%",
    flexShrink: 0,
    justifyContent: "space-between",
    paddingInlineEnd: 8,
  },
  picker: {
    justifyContent: "flex-start",
    minWidth: 0,
    maxWidth: "100%",
    height: { default: 34, "@media (pointer: coarse)": 40 },
    color: tokens.muted,
    borderRadius: radius.pill,
    fontFamily: "inherit",
    fontWeight: 450,
    fontSize: 12.5,
    gap: 4,
    paddingInlineStart: 8,
    paddingInlineEnd: 5,
    transform: "none",
  },
});
