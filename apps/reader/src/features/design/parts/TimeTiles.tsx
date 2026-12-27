import { SAMPLE_LIBRARY } from "@/features/design/sample-library";
import { ReturnRibbon } from "@/features/reader/ReadingPlaces";
import { FooterPageIndicator } from "@/features/reader/footer/FooterPageIndicator";
import { FooterScrubberCanvas } from "@/features/reader/footer/FooterScrubberCanvas";
import { TimeChart, Total } from "@/features/reading-sessions/ReadingSessions";
import { buildSample } from "@/features/reading-sessions/sample-sessions";
import {
  buildReadingSessionsOverview,
  DEFAULT_READING_SESSION_RANGE,
  formatReadingDuration,
  type ReadingSessionRange,
} from "@/lib/reading-session-stats";
import { SPRINGS, springCurve } from "@workbench/elements/spring";
import { PEN_MOTION } from "@zsh-eng/text-highlighter/pen";
import { useMemo, useState } from "react";
import { Caption, Switch, Tile, TileHead } from "../bento";
import { WALDEN_CHAPTERS, WALDEN_PAGES, WALDEN_START_PAGES } from "./sample";

/** The curves' box: x from 4 to 136, progress from 106 (none) to 14 (all). */
const X0 = 4;
const X1 = 136;
const Y0 = 106;
const Y1 = 14;
const at = (time: number, progress: number) =>
  `${(X0 + time * (X1 - X0)).toFixed(1)} ${(Y0 - progress * (Y0 - Y1)).toFixed(1)}`;

/** A cubic Bézier easing, as CSS gives it, drawn as itself. */
function bezierPath([x1, y1, x2, y2]: readonly number[]) {
  return `M${at(0, 0)}C${at(x1!, y1!)} ${at(x2!, y2!)} ${at(1, 1)}`;
}

/** A spring drawn from the points the sheet plays, evenly in time. */
function pointsPath(points: readonly number[]) {
  return points
    .map((progress, index) => `${index ? "L" : "M"}${at(index / (points.length - 1), progress)}`)
    .join("");
}

/** A sheet's move from its first detent to full height on a phone. */
const SHEET_MOVE_PX = 400;

const CURVES = (() => {
  const sheet = springCurve(SPRINGS.sheet, SHEET_MOVE_PX);
  const { drawOn, liftOff } = PEN_MOTION;
  return [
    {
      name: "Draw on",
      path: bezierPath(drawOn.easing),
      detail: `cubic-bezier(${drawOn.easing.join(", ")})`,
      time: `${drawOn.speed} px a ms, ${drawOn.minMs} ms at least`,
    },
    {
      name: "Sheet",
      path: pointsPath(sheet.points),
      detail: `spring ${SPRINGS.sheet.response} s, damping ${SPRINGS.sheet.dampingRatio}`,
      time: `${Math.round(sheet.duration)} ms for ${SHEET_MOVE_PX} px`,
    },
    {
      name: "Lift off",
      path: bezierPath(liftOff.easing),
      detail: `cubic-bezier(${liftOff.easing.join(", ")})`,
      time: `${liftOff.speed} px a ms, ${liftOff.minMs} ms at least`,
    },
  ];
})();

/**
 * Motion: the pen's draw-on and lift-off, and the sheet's spring, each
 * drawn from the values the code runs on, with its time.
 */
export function MotionTile() {
  return (
    <Tile
      place={[5, 4, 18, 3]}
      label="Motion"
      className="flex min-h-[320px] flex-col gap-4 px-6 pt-6 pb-5 md:px-7 md:pt-7"
    >
      <TileHead label="Motion" />
      <ul className="grid flex-1 grid-cols-3 items-center gap-4 md:gap-[22px]">
        {CURVES.map((curve) => (
          <li key={curve.name} className="flex min-w-0 flex-col gap-2">
            <svg
              viewBox="0 0 140 110"
              role="img"
              aria-label={`${curve.name}: ${curve.detail}, ${curve.time}`}
              className="block w-full overflow-visible"
            >
              <path d="M4 4V106H136" fill="none" stroke="var(--border)" strokeWidth="1" />
              <path
                d={`M${at(0, 0)}L${at(1, 1)}`}
                fill="none"
                stroke="var(--border)"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
              <path
                d={curve.path}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle
                cx={X1}
                cy={Y1}
                r="5.5"
                fill="var(--highlighter-band)"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
            <Caption>
              {curve.name}
              <span className="block font-numeric text-[10.5px] text-muted-foreground/80 tabular-nums">
                {curve.time}
              </span>
            </Caption>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

/** Keep just the previous jump, so the ribbon works in either direction. */
export function PageRulerTile() {
  const [{ page, previous }, setPlace] = useState({ page: 123, previous: WALDEN_PAGES.current });
  const [preview, setPreview] = useState<number>();
  const current = preview ?? page;
  const jump = (next: number) => {
    setPreview(undefined);
    if (next !== page) setPlace({ page: next, previous: page });
  };
  const chapter = WALDEN_START_PAGES.filter((start) => start <= current).length - 1;
  return (
    <Tile
      place={[9, 4, 21, 3]}
      label="Page ruler"
      tone="dark"
      className="flex min-h-[392px] flex-col p-6 ring-1 ring-border ring-inset md:p-7"
    >
      <TileHead label="Page ruler" />
      <div className="flex flex-1 flex-col justify-center pb-14">
        <p className="mb-2 text-center text-xs text-muted-foreground">Chapter {chapter + 1}</p>
        <p className="mb-6 flex h-20 items-center justify-center text-center font-serif text-[31px] leading-tight">
          {WALDEN_CHAPTERS[chapter]?.title}
        </p>
        <FooterScrubberCanvas
          currentPage={current}
          totalPages={WALDEN_PAGES.total}
          chapterStartPages={WALDEN_START_PAGES}
          onScrubPreview={setPreview}
          onScrubCommit={jump}
        />
        <FooterPageIndicator
          currentPage={current}
          totalPages={WALDEN_PAGES.total}
          testId="design-page-indicator"
        />
      </div>
      <ReturnRibbon
        key={previous}
        covered={preview !== undefined}
        ribbon={{ page: previous, left: previous < page, run: () => jump(previous) }}
      />
    </Tile>
  );
}

type Scale = "week" | "month" | "year";

const RANGES: Record<Scale, ReadingSessionRange> = {
  week: { kind: "rolling", days: 7 },
  month: DEFAULT_READING_SESSION_RANGE,
  year: { kind: "rolling", days: 365 },
};

/**
 * Numbers: the Journal’s Statistics total and chart, on a made-up year of
 * reading. A week's and a month's bars are days, and the longest is named.
 */
export function NumbersTile() {
  const [scale, setScale] = useState<Scale>("month");
  const [now] = useState(() => Date.now());
  const sample = useMemo(() => buildSample(SAMPLE_LIBRARY, now).data, [now]);
  const overview = useMemo(
    () =>
      buildReadingSessionsOverview({
        ...sample,
        range: RANGES[scale],
        now,
      }),
    [now, sample, scale],
  );
  return (
    <Tile
      place={[9, 4, 18, 3]}
      label="Numbers"
      className="flex min-h-[392px] flex-col justify-between gap-2 px-6 pt-6 pb-5 md:px-7 md:pt-7"
    >
      <TileHead label="Numbers">
        <Switch
          label="Period"
          value={scale}
          options={[
            { id: "week", label: "Week" },
            { id: "month", label: "Month" },
            { id: "year", label: "Year" },
          ]}
          onChange={setScale}
        />
      </TileHead>
      <dl className="mt-3">
        <Total label="Reading time" value={formatReadingDuration(overview.totalActiveMs)} />
      </dl>
      <TimeChart buckets={overview.timeBuckets} days={scale !== "year"} />
    </Tile>
  );
}
