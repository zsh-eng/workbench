import { PenMark } from "@/components/PenMark";
import { APP_TITLE_TYPE } from "@/components/app-header-styles";
import { GROUP_LABEL_TYPE, SURFACE_TITLE_TYPE } from "@/components/type-voices";
import { getReadingFont, READING_FONTS } from "@/lib/reading-fonts";
import { cn } from "@/lib/utils";
import { READER_FONT_SIZE_DEFAULT_PX } from "@/types/reader.types";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Switch, Tile, TileHead, TuneButton } from "../bento";
import { RulerSetting, TuneActions, TuneRow, useTune } from "../tune";

const LORA = getReadingFont("lora").stack;

/** A face's row: its letters, its name, and what it sets. */
function Face({
  className,
  style,
  name,
  role,
  children,
}: {
  className: string;
  style?: CSSProperties;
  name: string;
  role: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-baseline gap-[18px] border-t border-border py-[15px]">
      <span
        aria-hidden="true"
        className={cn("w-[86px] shrink-0 text-[46px] leading-none", className)}
        style={style}
      >
        Aa
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium">{name}</span>
        <span className="text-[12.5px] text-muted-foreground">{role}</span>
        {children}
      </span>
    </li>
  );
}

/**
 * The type voices as the app sets them, each with its size as this window
 * computes it: a phone's titles are smaller than a laptop's.
 */
const VOICES = [
  { role: "A page’s title", className: APP_TITLE_TYPE, text: "Library" },
  {
    role: "A sheet’s title",
    className: SURFACE_TITLE_TYPE,
    text: "Appearance",
  },
  {
    role: "The book",
    className: "leading-[1.5]",
    style: { fontFamily: LORA, fontSize: READER_FONT_SIZE_DEFAULT_PX },
    text: "Books are the treasured wealth of the world.",
  },
  { role: "A row", className: "text-sm font-medium", text: "Line spacing" },
  { role: "A group’s label", className: GROUP_LABEL_TYPE, text: "Reading" },
  {
    role: "The running foot",
    className:
      "font-numeric text-[10px] font-medium tracking-[0.14em] uppercase tabular-nums",
    text: "p. 74 of 268",
  },
] as const;

function Voice({
  role,
  className,
  style,
  text,
}: (typeof VOICES)[number] & { style?: CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState("");
  useLayoutEffect(() => {
    const words = ref.current;
    if (!words) return;
    const measure = () => {
      const style = getComputedStyle(words);
      const family = style.fontFamily.split(",")[0]!.replace(/["']/g, "");
      setSize(`${Math.round(parseFloat(style.fontSize))} px ${family}`);
    };
    measure();
    void document.fonts.ready.then(measure);
    const sizes = new ResizeObserver(measure);
    sizes.observe(document.documentElement);
    return () => sizes.disconnect();
  }, []);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 border-t border-border py-3">
      <span
        ref={ref}
        className={cn("min-w-0 truncate", className)}
        style={style}
      >
        {text}
      </span>
      <span className="text-right text-[12.5px] text-muted-foreground">
        {role}
        <span className="block font-numeric text-[11px] tabular-nums">
          {size}
        </span>
      </span>
    </li>
  );
}

/**
 * Type: the three faces of the app, and the voices it sets in them. The
 * serif names, the sans does, and the book has its own face.
 */
export function TypeTile() {
  const [view, setView] = useState<"faces" | "scale">("faces");
  const others = READING_FONTS.filter((font) => font.id !== "lora");
  return (
    <Tile
      place={[1, 7, 11, 3]}
      label="Type"
      wide
      // The letters take what the faces leave of the tile's width.
      className="@container flex min-h-[392px] flex-col p-6 md:p-7"
    >
      <TileHead label="Type">
        <Switch
          label="Show type’s"
          value={view}
          options={[
            { id: "faces", label: "Faces" },
            { id: "scale", label: "Scale" },
          ]}
          onChange={setView}
        />
      </TileHead>
      {view === "faces" ? (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-[0.21em] left-[18px] font-serif text-[min(430px,calc((100cqw_-_360px)_*_1.05))] leading-none tracking-[-0.04em] select-none max-md:hidden"
          >
            Aa
          </span>
          <ul className="relative mt-auto w-full md:ml-auto md:w-[330px] [&>li:first-child]:border-t-0">
            <Face
              className="font-serif"
              name="EB Garamond"
              role="Titles, names, numbers"
            />
            <Face
              className="font-sans font-medium"
              name="DM Sans"
              role="The app: labels and controls"
            />
            <Face
              className=""
              style={{ fontFamily: LORA }}
              name="Lora"
              role="The book, and seven more faces:"
            >
              <span className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[13px] text-foreground/80">
                {others.map((font) => (
                  <span key={font.id} style={{ fontFamily: font.stack }}>
                    {font.label}
                  </span>
                ))}
              </span>
            </Face>
          </ul>
        </>
      ) : (
        <ol className="mt-5 flex flex-col [&>li:first-child]:border-t-0">
          {VOICES.map((voice) => (
            <Voice key={voice.role} {...voice} />
          ))}
        </ol>
      )}
    </Tile>
  );
}

const MARKS: {
  mark: ComponentProps<typeof PenMark>["mark"];
  name: string;
  role: string;
  width: string;
  weight: number;
}[] = [
  {
    mark: "icon",
    name: "Spread",
    role: "The icon. An empty shelf.",
    width: "w-[190px]",
    weight: 5.5,
  },
  {
    mark: "manicule",
    name: "Manicule",
    role: "Points at the one action.",
    width: "w-[150px]",
    weight: 5,
  },
  {
    mark: "page",
    name: "Page",
    role: "A finished book.",
    width: "w-[140px]",
    weight: 5,
  },
  {
    mark: "quote",
    name: "Quote",
    role: "A shared highlight.",
    width: "w-[92px]",
    weight: 2.4,
  },
];

/**
 * The pen's marks: each one path laid down along a broad nib, in ink over
 * the band. Tune changes the nib's weight and the band, PenMark's own
 * values.
 */
export function MarksTile() {
  const tune = useTune();
  const [weight, setWeight] = useState(1);
  const [band, setBand] = useState(true);
  return (
    <Tile
      place={[8, 5, 11, 3]}
      label="Pen marks"
      className="flex min-h-[392px] flex-col p-6 md:p-7"
    >
      <div
        ref={tune.panelRef}
        role={tune.open ? "region" : undefined}
        aria-label={tune.open ? "Tune the pen marks" : undefined}
        onKeyDown={tune.open ? tune.onKeyDown : undefined}
        className="flex flex-1 flex-col justify-between gap-6"
      >
        <TileHead label="Pen marks">
          {tune.open ? (
            <TuneActions
              values={() =>
                JSON.stringify(
                  Object.fromEntries(
                    MARKS.map((entry) => [
                      entry.mark,
                      {
                        strokeWidth: +(entry.weight * weight).toFixed(2),
                        band,
                      },
                    ]),
                  ),
                  null,
                  2,
                )
              }
              onReset={() => {
                setWeight(1);
                setBand(true);
              }}
              onDone={tune.close}
            />
          ) : (
            <TuneButton ref={tune.tuneRef} onClick={tune.openTune} />
          )}
        </TileHead>
        <ul
          className={cn(
            "grid gap-x-[30px] gap-y-5 px-1.5 pb-0.5",
            tune.open
              ? "grid-cols-2 sm:grid-cols-4 sm:gap-x-5"
              : "grid-cols-2 md:grid-cols-[1.25fr_1fr]",
          )}
        >
          {MARKS.map((entry) => (
            // Marks and names each in a row; a longer role runs on below.
            <li key={entry.mark} className="flex flex-col gap-3.5">
              <span
                className={cn(
                  "flex items-end",
                  tune.open ? "h-[76px]" : "h-[88px]",
                )}
              >
                <PenMark
                  mark={entry.mark}
                  strokeWidth={entry.weight * weight}
                  band={band}
                  className={cn(entry.width, "max-w-full")}
                />
              </span>
              <span className="flex flex-col gap-px">
                <span className="font-serif text-[19px] leading-[1.2]">
                  {entry.name}
                </span>
                <span className="text-[12.5px] text-muted-foreground">
                  {entry.role}
                </span>
              </span>
            </li>
          ))}
        </ul>
        {tune.open && (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <RulerSetting
              name="Weight"
              value={weight}
              min={0.4}
              max={2}
              step={0.05}
              valueText={`× ${weight.toFixed(2)}`}
              onChange={setWeight}
            />
            <TuneRow name="Band">
              <Switch
                label="Band"
                value={band ? "on" : "off"}
                options={[
                  { id: "on", label: "On" },
                  { id: "off", label: "Off" },
                ]}
                onChange={(next) => setBand(next === "on")}
                className="text-sm"
              />
            </TuneRow>
          </div>
        )}
      </div>
    </Tile>
  );
}
