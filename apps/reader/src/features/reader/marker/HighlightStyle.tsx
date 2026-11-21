import {
  SettingsGroup,
  SettingsSection,
} from "@/components/appearance/settings-layout";
import { GROUP_LABEL_TYPE } from "@/components/type-voices";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { getReadingFont } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import { lazy, Suspense, type CSSProperties, type ReactNode } from "react";
import {
  setPaperPreference,
  usePaperPreference,
  type HighlightNib,
} from "../paper/paper-preference";
import type { HighlightMark } from "@zsh-eng/text-highlighter/pen";
import { PenArt } from "./PenArt";

const MarkerStrokes = lazy(() =>
  import("./MarkerStrokes").then((module) => ({
    default: module.MarkerStrokes,
  })),
);

const NIBS: { value: HighlightNib; label: string }[] = [
  { value: "plain", label: "Plain" },
  { value: "chisel", label: "Chisel" },
  { value: "bullet", label: "Bullet" },
  { value: "fine", label: "Fine" },
];

const MARKS: { value: HighlightMark; label: string }[] = [
  { value: "highlight", label: "Highlight" },
  { value: "underline", label: "Underline" },
  { value: "strike", label: "Strike" },
];

function Mark({ color, children }: { color: string; children: ReactNode }) {
  return (
    <mark
      className="epub-highlight"
      data-color={color}
      data-highlight-start="true"
      data-highlight-end="true"
    >
      {children}
    </mark>
  );
}

/**
 * Words drawn as the page draws them: the plain fill and bands, or a
 * pen's strokes, laid by `MarkerStrokes` over the marks inside. The marks
 * carry no highlight id, so the reader's tools pass them by.
 */
function Drawn({
  nib,
  mark,
  className,
  style,
  children,
}: {
  nib: HighlightNib;
  mark: HighlightMark;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("relative", className)}
      style={style}
      data-highlight-mark={mark === "highlight" ? undefined : mark}
    >
      {children}
      {nib !== "plain" && (
        <Suspense fallback={null}>
          <MarkerStrokes nib={nib} mark={mark} content={`${nib}:${mark}`} />
        </Suspense>
      )}
    </span>
  );
}

/**
 * The nibs as pens standing in a tray, as Highlighters' own page sets them
 * out: the chosen one lifted, the rest sunk into the tray.
 */
function NibTray({ value }: { value: HighlightNib }) {
  return (
    <div
      role="group"
      aria-label="Nib"
      className="flex justify-around rounded-2xl bg-foreground/[0.04] px-1 pt-2"
    >
      {NIBS.map((nib) => {
        const chosen = nib.value === value;
        return (
          <button
            key={nib.value}
            type="button"
            aria-pressed={chosen}
            aria-label={`${nib.label} nib`}
            onClick={() => setPaperPreference({ nib: nib.value })}
            className="flex w-16 flex-col items-center gap-1 rounded-xl pb-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="relative block h-[96px] w-[40px] overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]">
              <span
                className={cn(
                  "absolute inset-x-0 top-0 block transition-transform duration-300 ease-[cubic-bezier(0.3,1.35,0.5,1)] motion-reduce:transition-none",
                  chosen ? "translate-y-0" : "translate-y-[22px]",
                )}
              >
                <PenArt nib={nib.value} />
              </span>
            </span>
            <span
              className={cn(
                "text-[12px] font-medium transition-colors",
                chosen ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {nib.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The marks as specimens: each word drawn as its mark, with the chosen nib. */
function MarkChoices({
  nib,
  value,
  face,
}: {
  nib: HighlightNib;
  value: HighlightMark;
  face: string;
}) {
  return (
    <div role="group" aria-label="Mark" className="grid grid-cols-3 gap-2">
      {MARKS.map((mark) => {
        const chosen = mark.value === value;
        return (
          <button
            key={mark.value}
            type="button"
            aria-pressed={chosen}
            aria-label={mark.label}
            onClick={() => setPaperPreference({ mark: mark.value })}
            className={cn(
              "rounded-xl border bg-background px-2 py-3 text-center text-[15px] text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              chosen
                ? "border-foreground/80"
                : "border-border/60 hover:border-foreground/30",
            )}
          >
            <Drawn
              nib={nib}
              mark={mark.value}
              className="inline-block"
              style={{ fontFamily: face }}
            >
              <Mark color="yellow">{mark.label}</Mark>
            </Drawn>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Paper → Highlights: the pen highlights are drawn with, as
 * Highlighters offers it, a nib and a mark. The nib shapes a stroke's ends;
 * the mark says where it lies on the words. A few words of a page show the
 * choice in every colour.
 */
export function HighlightStyleGroup({
  compact = false,
  id,
  description,
  className,
}: {
  compact?: boolean;
  /** For Settings: the section's anchor, its words and its scroll margin. */
  id?: string;
  description?: string;
  className?: string;
}) {
  const paper = usePaperPreference();
  const { settings } = useReaderSettings();
  const face = getReadingFont(settings.fontFamily).stack;
  const pigment =
    paper.grain !== "off" &&
    paper.nib !== "plain" &&
    paper.mark === "highlight";
  return (
    <SettingsSection
      compact={compact}
      id={id}
      title="Highlights"
      description={description}
      className={className}
    >
      <SettingsGroup compact={compact}>
        <div className="space-y-3 py-3" data-highlight-style="">
          <Drawn
            nib={paper.nib}
            mark={paper.mark}
            className="block rounded-xl border border-border/60 bg-background px-4 py-3 text-[17px] leading-[1.7] text-foreground"
            style={{ fontFamily: face }}
          >
            “<Mark color="yellow">Curiouser and curiouser!</Mark>” cried Alice
            (she was <Mark color="green">so much surprised</Mark>, that for the
            moment she <Mark color="blue">quite forgot</Mark> how to speak{" "}
            <Mark color="magenta">good English</Mark>).
          </Drawn>
          <h4 className={GROUP_LABEL_TYPE}>Nib</h4>
          <NibTray value={paper.nib} />
          <h4 className={GROUP_LABEL_TYPE}>Mark</h4>
          <MarkChoices nib={paper.nib} value={paper.mark} face={face} />
          {pigment && (
            <p className="text-[12px] text-muted-foreground">
              On paper with grain, a pen’s highlight is pigment in the sheet,
              cut by a chisel.
            </p>
          )}
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
