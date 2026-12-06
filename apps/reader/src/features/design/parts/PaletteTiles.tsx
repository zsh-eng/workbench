import { PenMark } from "@/components/PenMark";
import { APPEARANCE_MODES } from "@/components/appearance/Paper";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import {
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from "@/lib/highlight-constants";
import { isDayPaper, PAPER_LABELS } from "@/lib/reader-papers";
import { getReadingFont } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import {
  DAY_PAPERS,
  NIGHT_PAPERS,
  type ReaderTheme,
} from "@/types/reader.types";
import { useLayoutEffect, useRef, useState } from "react";
import { Switch, Tile, TileHead } from "../bento";
import { useFitScale } from "../fit";

const LORA = getReadingFont("lora").stack;
const LABEL =
  "text-[10.5px] leading-3.5 tracking-[0.14em] whitespace-nowrap uppercase";
const named = (ink: HighlightColor) =>
  `${ink[0]!.toUpperCase()}${ink.slice(1)}`;

/**
 * The four inks: each as a light paper lays it, the narrower band an
 * underline or strike draws in it, and as a dark paper lays it, with the
 * words on it lit in the ink. The papers' own classes give the colours,
 * so this tile shows both papers in any paper.
 */
export function InksTile() {
  return (
    <Tile
      place={[1, 5, 8, 3]}
      label="Inks"
      tone="bare"
      className="grid min-h-[300px] grid-cols-[1.5fr_1fr_1fr_1fr]"
    >
      {HIGHLIGHT_COLORS.map(({ name }, index) => (
        <div key={name} className="flex min-w-0 flex-col">
          <div
            className="light flex flex-1 flex-col justify-between px-4 py-5 text-foreground md:px-[22px] md:py-[26px]"
            style={{ background: `var(--${name}-secondary)` }}
          >
            {index === 0 ? (
              <h2 className={cn(LABEL, "font-normal opacity-60")}>Inks</h2>
            ) : (
              <span className="h-3.5" />
            )}
            <span className="text-[13px] font-medium">{named(name)}</span>
          </div>
          {/* The band is App.css's own, from the ink and its line. */}
          <mark
            aria-hidden="true"
            className="epub-highlight light block h-[34px] cursor-default"
            data-color={name}
            style={{ background: "var(--highlight-band)" }}
          />
          <div
            className="dark flex h-24 items-center justify-between px-4 md:px-[22px]"
            style={{
              background: `var(--${name}-secondary)`,
              color: `var(--${name}-secondary-foreground)`,
            }}
          >
            <span className="text-2xl" style={{ fontFamily: LORA }}>
              Aa
            </span>
            {index === 0 && (
              <span className={cn(LABEL, "opacity-80 max-sm:hidden")}>
                On dark
              </span>
            )}
          </div>
        </div>
      ))}
    </Tile>
  );
}

type Papers = "day" | "night";

/** Each paper's sheet, where it lies in the fan, and its turn. */
const FAN: { paper: ReaderTheme; x: number; turn: number }[] = [
  { paper: "light", x: 0, turn: -7 },
  { paper: "flexoki-light", x: 82, turn: -3 },
  { paper: "dark", x: 172, turn: 3 },
  { paper: "night", x: 254, turn: 7 },
  { paper: "flexoki-dark", x: 330, turn: 4 },
];

/**
 * The papers as sheets, fanned: by day Light and Flexoki light lie on top,
 * by night Dark, Night and Flexoki dark. Each sheet takes its paper's
 * class, so its colours are the paper's own.
 */
export function PaperTile() {
  const { settings } = useReaderSettings();
  // It opens on the papers of the hour this page is on.
  const [papers, setPapers] = useState<Papers>(() =>
    isDayPaper(settings.theme) ? "day" : "night",
  );
  const front: readonly ReaderTheme[] =
    papers === "day" ? DAY_PAPERS : NIGHT_PAPERS;
  const [stageRef, scale] = useFitScale<HTMLDivElement>(480, 176, 1);
  return (
    <Tile
      place={[6, 4, 8, 2]}
      label="Paper"
      className="flex flex-col gap-4 p-6 md:p-7"
    >
      <TileHead label="Paper">
        <Switch
          label="Papers"
          value={papers}
          options={[
            { id: "day", label: "By day" },
            { id: "night", label: "By night" },
          ]}
          onChange={setPapers}
        />
      </TileHead>
      <div
        ref={stageRef}
        className="relative aspect-[480/190] min-h-0 xl:aspect-auto xl:flex-1"
      >
        <ol
          aria-label={papers === "day" ? "Day papers" : "Night papers"}
          className="absolute top-0 left-1/2 h-[176px] w-[480px] origin-top"
          style={{ transform: `translateX(-50%) scale(${scale})` }}
        >
          {FAN.map(({ paper, x, turn }, order) => {
            const shown = front.includes(paper);
            return (
              <li
                key={paper}
                aria-hidden={!shown}
                className={cn(
                  paper,
                  "absolute top-2 flex h-[158px] w-[148px] flex-col justify-between rounded-xl bg-background p-4 text-foreground ring-1 ring-foreground/10 transition-[translate,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                  "shadow-[0_16px_28px_-18px_rgb(0_0_0/0.35)]",
                  !shown && "translate-y-3",
                )}
                style={{
                  left: x,
                  rotate: `${turn}deg`,
                  zIndex: shown ? 10 + order : order,
                }}
              >
                <span
                  className="text-[30px] leading-none"
                  style={{ fontFamily: LORA }}
                >
                  Aa
                </span>
                <span className="text-xs text-muted-foreground">
                  {PAPER_LABELS[paper]}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </Tile>
  );
}

/** The greys of the interface, by their tokens, ink first, paper last. */
const GREYS = [
  { name: "Ink", token: "--foreground" },
  { name: "Muted", token: "--muted-foreground" },
  { name: "Ring", token: "--ring" },
  { name: "Rule", token: "--border" },
  { name: "Tile", token: "--secondary" },
  { name: "Paper", token: "--background" },
] as const;

/** A colour as sRGB channels, 0–255, and its opacity, 0–1. */
type Rgba = readonly [number, number, number, number];

const hex = (value: number) =>
  value.toString(16).padStart(2, "0").toUpperCase();

/** A computed colour's opacity, as `rgba(r, g, b, a)` or `oklch(l c h / a)` give it. */
const LEGACY_OPACITY = /^rgba\((.*),\s*([\d.]+)\)$/;
const SLASH_OPACITY = /\s*\/\s*([\d.]+)(%?)\s*\)$/;

/** A computed colour without its opacity, and the opacity, 0–1. */
function opaqueOf(colour: string): [string, number] {
  const legacy = LEGACY_OPACITY.exec(colour);
  if (legacy) return [`rgb(${legacy[1]})`, Number(legacy[2])];
  const slash = SLASH_OPACITY.exec(colour);
  if (slash)
    return [
      colour.replace(SLASH_OPACITY, ")"),
      Number(slash[1]) / (slash[2] ? 100 : 1),
    ];
  return [colour, 1];
}

/**
 * A computed CSS colour in sRGB, read back from one pixel. The pixel is
 * drawn opaque, since a translucent one keeps too few bits of its colour;
 * the opacity comes from the colour itself.
 */
function rgbaOf(colour: string, context: CanvasRenderingContext2D): Rgba {
  const [opaque, opacity] = opaqueOf(colour);
  context.fillStyle = opaque;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return [red, green, blue, opacity];
}

const hexOf = ([red, green, blue]: Rgba) =>
  `#${hex(red)}${hex(green)}${hex(blue)}`;

/** WCAG relative luminance of a colour as it lies on its backdrop. */
function luminanceOf([red, green, blue, alpha]: Rgba, backdrop: Rgba): number {
  const linear = (channel: number, under: number) => {
    const value = (channel * alpha + under * (1 - alpha)) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear(red, backdrop[0]) +
    0.7152 * linear(green, backdrop[1]) +
    0.0722 * linear(blue, backdrop[2])
  );
}

const contrastOf = (one: number, other: number) =>
  (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);

interface Grey {
  /** sRGB hex. */
  hex: string;
  /** The opacity, such as "10%", if the token has one. */
  opacity: string | null;
  /** The token its name is written in: the ink's or the paper's. */
  text: "--foreground" | "--background";
}

/**
 * The interface's greys, each named, its value read from the paper's live
 * token as the screen shows it. Another paper shows its own. Each name is
 * in the ink or the paper, whichever stands out more on its grey.
 */
export function GreysTile() {
  const listRef = useRef<HTMLOListElement>(null);
  const [greys, setGreys] = useState<Grey[]>([]);
  useLayoutEffect(() => {
    const list = listRef.current;
    const tile = list?.parentElement;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!list || !tile || !context) return;
    const read = () => {
      const backdrop = rgbaOf(getComputedStyle(tile).backgroundColor, context);
      const colours = [...list.children].map((swatch) =>
        rgbaOf(getComputedStyle(swatch).backgroundColor, context),
      );
      const ink = luminanceOf(colours[0]!, backdrop);
      const paper = luminanceOf(colours.at(-1)!, backdrop);
      setGreys(
        colours.map((colour) => {
          const own = luminanceOf(colour, backdrop);
          return {
            hex: hexOf(colour),
            opacity: colour[3] < 1 ? `${Math.round(colour[3] * 100)}%` : null,
            text:
              contrastOf(own, paper) > contrastOf(own, ink)
                ? "--background"
                : "--foreground",
          };
        }),
      );
    };
    read();
    const themes = new MutationObserver(read);
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => themes.disconnect();
  }, []);
  const translucent = greys.some((grey) => grey.opacity);
  return (
    <Tile
      place={[6, 4, 10, 1]}
      label="Greys"
      className="@container min-h-[120px] ring-1 ring-border ring-inset"
    >
      <ol
        ref={listRef}
        // The board's widths where the tile has room; narrower, even ones,
        // and on a phone two rows of three.
        className="grid h-full grid-cols-3 @[360px]:grid-cols-6 @[520px]:grid-cols-[1.6fr_1fr_1fr_1fr_1fr_1.2fr]"
      >
        {GREYS.map(({ name, token }, index) => {
          const grey = greys[index];
          // Ink's name in the paper, the others' in the ink, until read.
          const text = grey?.text ?? (index ? "--foreground" : "--background");
          return (
            <li
              key={name}
              className="flex min-h-[120px] min-w-0 flex-col justify-end gap-1 px-2 pb-4 @[360px]:min-h-0 @[520px]:px-3"
              style={{ background: `var(${token})`, color: `var(${text})` }}
            >
              <span className="text-[10px] tracking-[0.14em] uppercase opacity-70">
                {name}
              </span>
              <span
                className="font-numeric text-[10px] tracking-[0.02em] whitespace-nowrap tabular-nums @[520px]:text-[10.5px]"
                data-token={token}
              >
                {grey?.hex}
                {/* A translucent token's opacity goes under its hex; the
                    others keep the line, so the names stay in a row. */}
                {translucent && (
                  <span className="block">{grey?.opacity ?? " "}</span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </Tile>
  );
}

const MODE_MARKS = { light: "sun", dark: "moon", system: "half" } as const;

/**
 * Light, Dark and Match system as the pen draws them, the one this window
 * shows filled with the band, as the account menu marks it.
 */
export function LightDarkTile() {
  const { appearanceMode } = useReaderSettings();
  return (
    <Tile
      place={[10, 3, 8, 2]}
      label="Light, dark, system"
      className="flex min-h-[248px] flex-col justify-between p-6 md:p-7"
    >
      <TileHead label="Light, dark, system" />
      <ul className="grid grid-cols-3 justify-items-center pb-2">
        {APPEARANCE_MODES.map((mode) => {
          const chosen = mode.value === appearanceMode;
          return (
            <li key={mode.value} className="flex flex-col items-center gap-3">
              <PenMark
                mark={MODE_MARKS[mode.value]}
                strokeWidth={2.6}
                band={chosen}
                className="w-[74px] max-w-full"
              />
              <span
                className={cn(
                  "text-[13px]",
                  chosen ? "font-medium" : "text-muted-foreground",
                )}
              >
                {mode.short}
              </span>
            </li>
          );
        })}
      </ul>
    </Tile>
  );
}

/** Reader, signed, on a sheet of its yellow. */
export function SignatureTile() {
  return (
    <Tile
      place={[10, 3, 10, 1]}
      label="Signature"
      tone="bare"
      className="grid min-h-[120px] place-items-center"
      style={{
        background: "var(--yellow-secondary)",
        color: "var(--yellow-secondary-foreground, var(--foreground))",
      }}
    >
      <PenMark mark="word" strokeWidth={3} className="w-[250px] max-w-[80%]" />
    </Tile>
  );
}
