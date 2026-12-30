import { useRef, useState } from "react";
import type { OwnedSetting } from "@/shared/owned-session";
import type { OwnedSession } from "@/web/data/owned-session";

// The host owns the values. Names and descriptions come from the agent.
// A shortcut and a menu selection must go through the same confirmation.
export function useComposerSettings(owned: OwnedSession) {
  const state = owned.state;
  const choices = state?.settings.filter((s) => s.options.length) ?? [];
  const model = choices.find((s) => s.category === "model");
  const effort = choices.find((s) => s.category === "effort");
  const mode = choices.find((s) => s.category === "mode");
  const more = choices.filter((s) => s !== model && s !== effort && s !== mode);
  const [question, ask] = useState<{
    id: string;
    value: string;
    previous: string;
    confirm: string;
  }>();
  const [problem, report] = useState<string>();
  const [pending, setPending] = useState<string>();
  const busy = useRef(false);
  const locked = (s: OwnedSetting) =>
    !state || state.status === "exited" || (!!s.idleOnly && state.status !== "idle");
  async function apply(setting: OwnedSetting, value: string) {
    if (busy.current || locked(setting)) return;
    ask(undefined);
    report(undefined);
    busy.current = true;
    setPending(setting.name);
    try {
      await owned.act({ action: "setting", id: setting.id, value });
    } catch (err) {
      report(err instanceof Error ? err.message : "The agent could not apply this setting.");
    } finally {
      setPending(undefined);
      busy.current = false;
    }
  }
  const onChoose = (setting: OwnedSetting, value: string) => {
    const option = setting.options.find((entry) => entry.value === value);
    if (busy.current || locked(setting) || !option || value === setting.value) return;
    if (option.confirm)
      ask({ id: setting.id, value, previous: setting.value, confirm: option.confirm });
    else void apply(setting, value);
  };
  const asked =
    question &&
    choices.find((s) => s.id === question.id && s.value === question.previous && !locked(s));
  const option =
    asked &&
    asked.options.find((o) => o.value === question?.value && o.confirm === question?.confirm);
  if (question && !option) ask(undefined);
  const steps = mode?.cycle?.filter((value) =>
    mode.options.some((option) => option.value === value),
  );
  const cycle =
    mode && steps?.length && !locked(mode)
      ? () => {
          const value = steps[(steps.indexOf(mode.value) + 1) % steps.length]!;
          onChoose(mode, value);
        }
      : undefined;
  return {
    model,
    effort,
    mode,
    more,
    pending,
    problem,
    clear: () => report(undefined),
    cycle,
    confirm:
      asked && option
        ? { option, cancel: () => ask(undefined), accept: () => void apply(asked, option.value) }
        : undefined,
    onChoose,
    disabled: locked,
    working: state?.status === "working",
  };
}
export type ComposerSettings = ReturnType<typeof useComposerSettings>;
