import {
  InkChoices,
  SettingsRow,
} from "@/components/appearance/settings-layout";
import { Switch } from "@/components/ui/switch";
import { useId } from "react";
import type { PaperGrain } from "./paper-grain";
import {
  setPaperPreference,
  usePaperPreference,
  type LeafGrip,
  type PageTurnStyle,
  type PaperInk,
  type PaperPreference,
} from "./paper-preference";

const PAGE_TURNS: { value: PageTurnStyle; label: string }[] = [
  { value: "slide", label: "Slide" },
  { value: "curl", label: "Curl" },
  { value: "curl-v1", label: "First curl" },
];
const GRAINS: { value: PaperGrain; label: string }[] = [
  { value: "off", label: "Plain" },
  { value: "fine", label: "Fine" },
  { value: "rich", label: "Laid" },
];
const INKS: { value: PaperInk; label: string }[] = [
  { value: "on", label: "On paper" },
  { value: "in", label: "In paper" },
  { value: "gl", label: "WebGL" },
];
const GRIPS: { value: LeafGrip; label: string }[] = [
  { value: "anywhere", label: "Anywhere" },
  { value: "edge", label: "At the edge" },
];

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <label
        htmlFor={id}
        className="cursor-pointer text-sm font-medium text-foreground"
      >
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/**
 * Appearance row: the page turn and how the leaf is held, the paper's
 * grain and its ink, and the turn's feel. Highlights are chosen with the
 * paper (marker/HighlightStyle.tsx). Each choice is a row's, in ink alone.
 * Debug mode only while the curl is a prototype; it follows the Reading
 * view row in the Page tab.
 */
export function PaperRow() {
  const paper = usePaperPreference();
  const update = (change: Partial<PaperPreference>) =>
    setPaperPreference(change);
  return (
    <div className="pb-3" data-paper-row={paper.pageTurn}>
      <SettingsRow
        label={
          <span className="flex items-center gap-2">
            Page turn
            <span className="rounded-full border border-border/70 px-1.5 py-px text-[10px] font-medium text-muted-foreground">
              Debug
            </span>
          </span>
        }
      >
        <InkChoices
          label="Page turn"
          value={paper.pageTurn}
          options={PAGE_TURNS}
          onChange={(pageTurn) => update({ pageTurn })}
        />
      </SettingsRow>
      <SettingsRow label="Paper">
        <InkChoices
          label="Paper"
          value={paper.grain}
          options={GRAINS}
          onChange={(grain) => update({ grain })}
        />
      </SettingsRow>
      {paper.grain !== "off" && (
        <SettingsRow label="Ink">
          <InkChoices
            label="Ink"
            value={paper.ink}
            options={INKS}
            onChange={(ink) => update({ ink })}
          />
        </SettingsRow>
      )}
      {paper.pageTurn === "curl" && (
        <SettingsRow label="Hold">
          <InkChoices
            label="Hold"
            value={paper.grip}
            options={GRIPS}
            onChange={(grip) => update({ grip })}
          />
        </SettingsRow>
      )}
      {paper.pageTurn !== "slide" && (
        <div className="space-y-3 rounded-[1.25rem] border border-border/50 bg-secondary/20 px-3 py-3">
          {paper.pageTurn === "curl" && (
            <Toggle
              label="Book edges"
              checked={paper.bookBlock}
              onChange={(bookBlock) => update({ bookBlock })}
            />
          )}
          <Toggle
            label="Ink shows through"
            checked={paper.showThrough}
            onChange={(showThrough) => update({ showThrough })}
          />
          <Toggle
            label="Haptics"
            checked={paper.haptics}
            onChange={(haptics) => update({ haptics })}
          />
          <Toggle
            label="Paper sound"
            checked={paper.sound}
            onChange={(sound) => update({ sound })}
          />
        </div>
      )}
    </div>
  );
}
