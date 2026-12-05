import { cn } from "@/lib/utils";
import { useReducedMotion } from "motion/react";
import type { CSSProperties } from "react";

const MARK_HEIGHTS = [14, 18, 22, 28, 34, 38, 34, 28, 22, 18, 14];
const CENTER_INDEX = Math.floor(MARK_HEIGHTS.length / 2);
const MARK_CENTER_SPACING = 10;

export const FOOTER_READY_DETAIL_DELAY = 0;

/**
 * Loading scrubber driven purely by CSS @keyframes (transform + opacity) on
 * the compositor thread so startup and relayout never contend with 13 JS
 * animation loops on the main thread.
 */
export function FooterScrubberLoading() {
  const reducedMotion = useReducedMotion();
  if (reducedMotion)
    return <div aria-hidden="true" className="h-14 border-t border-border/60" />;
  return (
    <div aria-hidden="true" className="relative h-14 w-full overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-border/70 to-transparent" />
      <div className="absolute inset-x-10 top-11 h-px bg-gradient-to-r from-transparent via-border/55 to-transparent" />

      <div className="reader-scrubber-drift absolute inset-x-0 top-1">
        <div
          className="absolute left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-foreground/90"
          style={{ top: -1, height: 8 }}
        />

        <div className="reader-scrubber-shimmer pointer-events-none absolute left-1/2 top-0 h-10 w-40 -translate-x-1/2 bg-gradient-to-r from-transparent via-foreground/14 to-transparent blur-[7px]" />
        <div className="relative h-10">
          {MARK_HEIGHTS.map((height, index) => {
            const distanceFromCenter = Math.abs(index - CENTER_INDEX);
            const isInnerBand = distanceFromCenter <= 1;
            const isMiddleBand = distanceFromCenter <= 3;
            const direction =
              index === CENTER_INDEX ? 0 : index < CENTER_INDEX ? -1 : 1;
            const xOffset = (index - CENTER_INDEX) * MARK_CENTER_SPACING;
            const xPeak =
              direction === 0
                ? 0
                : isInnerBand
                  ? direction * 1.3
                  : isMiddleBand
                    ? direction * 0.9
                    : direction * 0.45;

            return (
              <span
                key={`${height}-${index}`}
                className={cn(
                  "reader-scrubber-mark absolute top-0 block w-px -translate-x-1/2 rounded-full",
                  isInnerBand
                    ? "bg-foreground/55"
                    : isMiddleBand
                      ? "bg-muted-foreground/65"
                      : "bg-muted-foreground/45",
                )}
                style={
                  {
                    left: `calc(50% + ${xOffset}px)`,
                    height,
                    transformOrigin: "center top",
                    animationDelay: `${distanceFromCenter * 0.06}s`,
                    "--mark-op-start": isInnerBand
                      ? 0.35
                      : isMiddleBand
                        ? 0.24
                        : 0.16,
                    "--mark-op-peak": isInnerBand
                      ? 0.72
                      : isMiddleBand
                        ? 0.5
                        : 0.34,
                    "--mark-op-end": isInnerBand
                      ? 0.38
                      : isMiddleBand
                        ? 0.26
                        : 0.18,
                    "--mark-x-peak": `${xPeak}px`,
                    "--mark-y-peak": isInnerBand
                      ? "-1.6px"
                      : isMiddleBand
                        ? "-1px"
                        : "-0.55px",
                    "--mark-sy-start": isInnerBand
                      ? 0.92
                      : isMiddleBand
                        ? 0.95
                        : 0.97,
                    "--mark-sy-peak": isInnerBand
                      ? 1.1
                      : isMiddleBand
                        ? 1.04
                        : 1.02,
                    "--mark-sy-end": isInnerBand
                      ? 0.95
                      : isMiddleBand
                        ? 0.96
                        : 0.98,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
