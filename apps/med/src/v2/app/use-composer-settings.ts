import { useEffect, useState, useSyncExternalStore } from "react";
import type { OwnedSetting } from "@/shared/owned-session";
import type { OwnedSession } from "@/web/data/owned-session";

// A request belongs to the thread, even if navigation unmounts its
// workspace and the user comes back before the agent responds.
type Write = { pending?: string; problem?: string };
export function createSettingWrites() {
  const writes = new Map<string, Write>();
  const listeners = new Set<() => void>();
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    get: (id: string) => writes.get(id),
    set(id: string, change?: Write) {
      if (change) writes.set(id, change);
      else writes.delete(id);
      for (const fn of listeners) fn();
    },
  };
}
export type SettingWrites = ReturnType<typeof createSettingWrites>;
export function useSettingWrite(store: SettingWrites, id: string) {
  const write = useSyncExternalStore(store.subscribe, () => store.get(id));
  const [attempt, retry] = useState(1);
  const [carried] = useState(() => (write?.pending ? write : undefined));
  return {
    ...write,
    // When we arrived in the middle of a write, the prior workspace
    // receives the acknowledgement. Ask for a fresh state in this one.
    refresh: carried && carried !== write ? attempt : 0,
    retry: () => retry((n) => n + 1),
    busy: () => !!store.get(id)?.pending,
    set: (change?: Write) => store.set(id, change),
  };
}

// The host owns the values. Names and descriptions come from the agent.
// A shortcut and a menu selection must go through the same confirmation.
export function useComposerSettings(
  owned: OwnedSession,
  write: ReturnType<typeof useSettingWrite>,
  visible: boolean,
) {
  const state = owned.state;
  // A panel can cover the reply on resize. Drop open menus and any
  // unanswered warning with their controls, leaving in-flight writes alone.
  const choices = visible ? (state?.settings.filter((s) => s.options.length) ?? []) : [];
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
  const { problem, busy } = write;
  const waiting = owned.refreshing ? write.refresh : 0;
  // A hidden workspace may have received the permission receipt. Until
  // the new stream answers, never offer Send on the previous policy.
  const [slow, mark] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => mark(waiting), 6000);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  const pending = waiting ? "agent settings" : write.pending;
  const locked = (s: OwnedSetting) =>
    !state || state.status === "exited" || (!!s.idleOnly && state.status !== "idle");
  async function apply(setting: OwnedSetting, value: string) {
    if (busy() || locked(setting)) return;
    ask(undefined);
    write.set({ pending: setting.name });
    try {
      await owned.act({ action: "setting", id: setting.id, value });
      write.set();
    } catch (err) {
      write.set({
        problem:
          err instanceof Error && err.name === "TimeoutError"
            ? "Change unconfirmed. Check the agent settings before retrying."
            : err instanceof Error
              ? err.message
              : "The agent could not apply this setting.",
      });
    }
  }
  const onChoose = (setting: OwnedSetting, value: string) => {
    const option = setting.options.find((entry) => entry.value === value);
    if (busy() || locked(setting) || !option || value === setting.value) return;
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
    mode && steps?.length && !pending && !locked(mode)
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
    problem: waiting && waiting === slow ? "Med couldn’t verify the active mode." : problem,
    retry: waiting && waiting === slow ? write.retry : undefined,
    clear: () => write.set(),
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
