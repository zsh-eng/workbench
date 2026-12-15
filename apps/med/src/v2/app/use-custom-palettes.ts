import { useCallback, useEffect, useMemo, useState } from "react";
import {
  paletteTupleKey,
  substituteTemplate,
  type PaletteAction,
  type PaletteEntry,
  type PaletteFrecencyEntry,
  type PaletteItem,
} from "@/shared/palettes";
import type { PaletteCommandItem } from "@/v2/behaviors/palette";
import type { CommandPalettePlugin } from "@/v2/primitives/CommandPalette";
import type { V2IconName } from "@/v2/theme/icons";
import {
  keptPaletteFrecency,
  keptPaletteItems,
  keptPalettes,
  listPaletteFrecency,
  listPalettes,
  openExternalUrl,
  openMedAddress,
  readPaletteItems,
  recordPaletteVisit,
  resolveActionPreview,
  stepItemFrecency,
} from "@/web/data/palettes";

interface StepProgress {
  readonly paletteId: string;
  readonly stepIndex: number;
  readonly values: Record<string, string>;
  readonly labels: Record<string, string>;
  readonly confirming?: {
    readonly action: PaletteAction;
    readonly values: Record<string, string>;
    readonly labels: Record<string, string>;
  };
}

function runPaletteAction(
  action: PaletteAction,
  values: Record<string, string>,
  onNotice: (message: string) => void,
) {
  if (action.openMed) {
    const path = substituteTemplate(action.openMed, values, true);
    if (!openMedAddress(path)) onNotice("Could not open that Med address.");
    return;
  }
  if (action.openUrl) {
    const url = substituteTemplate(action.openUrl, values, true);
    if (!openExternalUrl(url)) onNotice("Blocked non-http(s) URL from palette.");
    return;
  }
  if (action.copy !== undefined) {
    const text = substituteTemplate(action.copy, values, Boolean(action.copyEncoded));
    void navigator.clipboard
      ?.writeText(text)
      .then(() => onNotice(`Copied ${action.label.toLowerCase()}.`))
      .catch(() => onNotice(`Could not copy ${action.label.toLowerCase()}.`));
  }
}

export const CUSTOM_PALETTE_PREFIX = "custom:";

/**
 * Loads user-defined `*.palette.yaml` definitions and their cached items from
 * the Med host when the command palette opens, supporting multi-step selection,
 * `action.confirm` prompts, and frecency ranking.
 * Outside systems: `/api/palettes*` host routes, clipboard.
 */
export function useCustomPalettes(open: boolean, onNotice: (message: string) => void) {
  const [entries, setEntries] = useState<readonly PaletteEntry[]>(
    () => keptPalettes()?.palettes ?? [],
  );
  const [frecency, setFrecency] = useState<{
    entries: readonly PaletteFrecencyEntry[];
    at: number;
  }>(() => ({ entries: keptPaletteFrecency() ?? [], at: Date.now() }));
  const [activeScope, setActiveScope] = useState<string | undefined>(undefined);
  const [stepProgress, setStepProgress] = useState<StepProgress | null>(null);
  const [itemsByKey, setItemsByKey] = useState<Record<string, readonly PaletteItem[]>>({});

  // Clear transient scope/step state whenever the palette closes (even via global ⌘K).
  if (!open && (activeScope !== undefined || stepProgress !== null)) {
    setActiveScope(undefined);
    setStepProgress(null);
  }

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    void listPalettes(abort.signal)
      .then((res) => {
        if (!abort.signal.aborted) setEntries(res.palettes);
      })
      .catch(() => {});
    void listPaletteFrecency(abort.signal)
      .then((list) => {
        if (!abort.signal.aborted) setFrecency({ entries: list, at: Date.now() });
      })
      .catch(() => {});
    return () => abort.abort();
  }, [open]);

  const activeEntry = useMemo(() => {
    if (!activeScope?.startsWith(CUSTOM_PALETTE_PREFIX)) return undefined;
    const id = activeScope.slice(CUSTOM_PALETTE_PREFIX.length);
    return entries.find((entry) => entry.id === id && entry.spec);
  }, [activeScope, entries]);

  const activeStepIndex =
    activeEntry && stepProgress?.paletteId === activeEntry.id ? stepProgress.stepIndex : 0;
  const activeValues = useMemo(
    () => (activeEntry && stepProgress?.paletteId === activeEntry.id ? stepProgress.values : {}),
    [activeEntry, stepProgress],
  );
  const activeConfirming =
    activeEntry && stepProgress?.paletteId === activeEntry.id ? stepProgress.confirming : undefined;

  useEffect(() => {
    if (!open || !activeEntry?.spec || activeConfirming) return;
    const step = activeEntry.spec.steps[activeStepIndex];
    if (!step) return;
    const key = `${activeEntry.id}\0${step.name}\0${paletteTupleKey(activeValues)}`;
    const abort = new AbortController();
    void readPaletteItems(
      { paletteId: activeEntry.id, step: step.name, values: activeValues },
      abort.signal,
    )
      .then((res) => {
        if (!abort.signal.aborted) {
          setItemsByKey((prev) => ({ ...prev, [key]: res.items }));
        }
      })
      .catch(() => {});
    return () => abort.abort();
  }, [open, activeEntry, activeStepIndex, activeValues, activeConfirming]);

  const handleScopeChange = useCallback((scopeId: string | undefined) => {
    setActiveScope(scopeId);
    setStepProgress(null);
  }, []);

  const handleBack = useCallback((): boolean => {
    if (!activeEntry?.spec || !stepProgress || stepProgress.paletteId !== activeEntry.id) {
      return false;
    }
    if (stepProgress.confirming) {
      setStepProgress({
        paletteId: stepProgress.paletteId,
        stepIndex: stepProgress.stepIndex,
        values: stepProgress.values,
        labels: stepProgress.labels,
      });
      return true;
    }
    if (stepProgress.stepIndex > 0) {
      const prevIndex = stepProgress.stepIndex - 1;
      const prevStep = activeEntry.spec.steps[prevIndex];
      const nextValues = { ...stepProgress.values };
      const nextLabels = { ...stepProgress.labels };
      if (prevStep) {
        delete nextValues[prevStep.name];
        delete nextLabels[prevStep.name];
      }
      setStepProgress({
        paletteId: stepProgress.paletteId,
        stepIndex: prevIndex,
        values: nextValues,
        labels: nextLabels,
      });
      return true;
    }
    return false;
  }, [activeEntry, stepProgress]);

  const validEntries = useMemo(
    () => entries.filter((entry) => Boolean(entry.spec && entry.spec.actions.length > 0)),
    [entries],
  );

  const rootItems = useMemo<readonly PaletteCommandItem<V2IconName>[]>(() => {
    return validEntries.map((entry) => {
      const spec = entry.spec!;
      const defaultAction = spec.actions.find((a) => a.default) ?? spec.actions[0]!;
      const keywords = [entry.keyword, entry.description, entry.where].filter(Boolean).join(" ");
      if (spec.steps.length === 0 && !defaultAction.confirm) {
        return {
          id: `${CUSTOM_PALETTE_PREFIX}${entry.id}`,
          group: "Custom",
          icon: "command",
          title: spec.title,
          aside: entry.keyword ? `${entry.keyword}` : undefined,
          keywords: keywords || undefined,
          run: () => runPaletteAction(defaultAction, {}, onNotice),
        };
      }
      return {
        id: `${CUSTOM_PALETTE_PREFIX}${entry.id}`,
        group: "Custom",
        icon: "command",
        title: spec.title,
        aside: entry.keyword ? `${entry.keyword}` : undefined,
        keywords: keywords || undefined,
        opens: `${CUSTOM_PALETTE_PREFIX}${entry.id}`,
      };
    });
  }, [validEntries, onNotice]);

  const scopePlugins = useMemo<readonly CommandPalettePlugin[]>(() => {
    return validEntries
      .filter((entry) => {
        const spec = entry.spec!;
        const defaultAction = spec.actions.find((a) => a.default) ?? spec.actions[0]!;
        return spec.steps.length > 0 || defaultAction.confirm;
      })
      .map((entry) => {
        const spec = entry.spec!;
        const defaultAction = spec.actions.find((a) => a.default) ?? spec.actions[0]!;
        const progress = stepProgress?.paletteId === entry.id ? stepProgress : null;
        const confirming =
          progress?.confirming ??
          (spec.steps.length === 0 && defaultAction.confirm
            ? { action: defaultAction, values: {}, labels: {} }
            : undefined);

        if (confirming) {
          const preview = resolveActionPreview(confirming.action, confirming.values);
          return {
            id: `${CUSTOM_PALETTE_PREFIX}${entry.id}`,
            title: `${spec.title} — Confirm`,
            placeholder: `Confirm ${confirming.action.label}…`,
            noun: "actions",
            items: () => [
              {
                id: `${entry.id}:confirm`,
                icon: "check" as const,
                title: `Confirm: ${confirming.action.label}`,
                aside: preview || undefined,
                run: () => {
                  if (Object.keys(confirming.values).length > 0) {
                    void recordPaletteVisit({
                      paletteId: entry.id,
                      values: confirming.values,
                      labels: confirming.labels,
                    }).catch(() => {});
                  }
                  runPaletteAction(confirming.action, confirming.values, onNotice);
                },
              },
              {
                id: `${entry.id}:cancel`,
                icon: "x" as const,
                title: "Cancel",
                keepOpen: spec.steps.length > 0,
                run: () => {
                  if (progress) {
                    setStepProgress({
                      paletteId: progress.paletteId,
                      stepIndex: progress.stepIndex,
                      values: progress.values,
                      labels: progress.labels,
                    });
                  }
                },
              },
            ],
          };
        }

        const stepIndex = progress?.stepIndex ?? 0;
        const lockedValues = progress?.values ?? {};
        const lockedLabels = progress?.labels ?? {};
        const step = spec.steps[stepIndex] ?? spec.steps[0]!;
        const isLastStep = stepIndex >= spec.steps.length - 1;
        const key = `${entry.id}\0${step.name}\0${paletteTupleKey(lockedValues)}`;
        const rawItems =
          itemsByKey[key] ??
          keptPaletteItems(entry.id, step.name, lockedValues)?.items ??
          step.source.options ??
          [];
        const weights = stepItemFrecency(
          frecency.entries,
          entry.id,
          step.name,
          lockedValues,
          frecency.at,
        );
        const ranked = [...rawItems].toSorted(
          (a, b) => (weights.get(b.value) ?? 0) - (weights.get(a.value) ?? 0),
        );
        const breadcrumb = Object.values(lockedLabels).join(" / ");
        return {
          id: `${CUSTOM_PALETTE_PREFIX}${entry.id}`,
          title: breadcrumb ? `${spec.title} · ${breadcrumb}` : spec.title,
          placeholder: breadcrumb ? `${breadcrumb} · ${step.placeholder}…` : `${step.placeholder}…`,
          noun: step.placeholder.toLowerCase(),
          items: () =>
            ranked.map((item) => ({
              id: `${entry.id}:${step.name}:${item.value}`,
              icon: "command" as const,
              title: item.label,
              aside: item.subtitle,
              keywords: [item.value, item.keywords].filter(Boolean).join(" "),
              keepOpen: !isLastStep || defaultAction.confirm,
              run: () => {
                const nextValues = { ...lockedValues, [step.name]: item.value };
                const nextLabels = { ...lockedLabels, [step.name]: item.label };
                if (!isLastStep) {
                  setStepProgress({
                    paletteId: entry.id,
                    stepIndex: stepIndex + 1,
                    values: nextValues,
                    labels: nextLabels,
                  });
                  return;
                }
                if (defaultAction.confirm) {
                  setStepProgress({
                    paletteId: entry.id,
                    stepIndex,
                    values: lockedValues,
                    labels: lockedLabels,
                    confirming: {
                      action: defaultAction,
                      values: nextValues,
                      labels: nextLabels,
                    },
                  });
                  return;
                }
                void recordPaletteVisit({
                  paletteId: entry.id,
                  values: nextValues,
                  labels: nextLabels,
                }).catch(() => {});
                runPaletteAction(defaultAction, nextValues, onNotice);
              },
            })),
        };
      });
  }, [validEntries, stepProgress, itemsByKey, frecency, onNotice]);

  return { rootItems, scopePlugins, handleScopeChange, handleBack };
}
