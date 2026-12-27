import { Pond } from "@/features/home/Pond";
import { ReturnRibbon } from "@/features/reader/ReadingPlaces";
import { getReadingFont } from "@/lib/reading-fonts";
import { useLayoutEffect, useRef, useState } from "react";
import { Switch, Tile, TileHead } from "../bento";
import { useFitScale } from "../fit";
import { Marked, PenText } from "./PenText";
import { SamplePanel, SheetSurface, type SheetPage } from "./sheets";
import { WALDEN_PAGE, WALDEN_PAGES } from "./sample";

const LORA = getReadingFont("lora").stack;
const VIEWS = [
  { id: "page", label: "Page" },
  { id: "note", label: "Endnote" },
  { id: "tools", label: "Tools" },
] as const;

function BookTools() {
  const [sheet, setSheet] = useState<SheetPage>("book");
  return (
    <>
      <div aria-hidden="true" className="absolute inset-0 bg-black/20" />
      <SheetSurface
        page={sheet}
        onBack={sheet === "book" ? undefined : () => setSheet("book")}
        className="absolute inset-x-0 bottom-0 max-h-[calc(100%-56px)] border-b-0"
        style={{ height: sheet === "book" ? undefined : 560 }}
      >
        <SamplePanel page={sheet} onOpen={setSheet} />
      </SheetSurface>
    </>
  );
}

/** A sample editorial note. The book text and illustration are the homepage's. */
export function PhoneTile() {
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("page");
  const [areaRef, scale] = useFitScale<HTMLDivElement>(390, 844, 0.96);
  const note = view === "note";
  const pageRef = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  function followNote() {
    follow.current = true;
    setView(note ? "page" : "note");
  }
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    pageRef.current
      ?.querySelector<HTMLButtonElement>(note ? ".reader-return" : ".reader-note-ref")
      ?.focus({ preventScroll: true });
  }, [note]);
  return (
    <Tile place={[9, 4, 1, 7]} label="Reading" className="flex flex-col gap-6 p-6 md:p-7">
      <TileHead label="Reading">
        <Switch label="Reading view" value={view} options={VIEWS} onChange={setView} />
      </TileHead>
      <div
        ref={areaRef}
        className="relative aspect-[390/844] w-full xl:aspect-auto xl:min-h-0 xl:flex-1"
      >
        <div
          ref={pageRef}
          role="group"
          aria-label="Reader, on a phone"
          className="absolute top-1/2 left-1/2 h-[844px] w-[390px] origin-center overflow-hidden rounded-[52px] bg-background text-foreground shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground)_9%,transparent),0_30px_60px_-30px_rgb(0_0_0/0.28)]"
          style={{ transform: `translate(-50%,-50%) scale(${scale})` }}
        >
          {scale > 0 && (
            <div className="px-9 pt-14" inert={view === "tools"}>
              <p className="text-center text-[10.5px] tracking-[0.16em] text-muted-foreground uppercase">
                Walden
              </p>
              <div className="my-6">
                <Pond />
              </div>
              <h3 className="mb-6 text-center font-serif text-[38px] leading-none">
                {note ? "Notes" : "Reading"}
              </h3>
              {note ? (
                <div className="text-[17px] leading-7" style={{ fontFamily: LORA }}>
                  <p className="mb-3 italic">1. “Grecian literature”</p>
                  <p>
                    Earlier in this chapter, Thoreau describes keeping a copy of Homer’s{" "}
                    <em>Iliad</em> on his table at Walden Pond.
                  </p>
                </div>
              ) : (
                <PenText
                  nib="chisel"
                  mark="highlight"
                  className="text-[16.5px] leading-[26px]"
                  style={{ fontFamily: LORA }}
                >
                  <p>
                    <Marked id="phone-a">{WALDEN_PAGE.marked}</Marked>
                    {WALDEN_PAGE.before}
                    <button
                      type="button"
                      className="reader-note-ref relative inline-block cursor-pointer px-[0.52em] align-super text-[0.72em] leading-none"
                      aria-label="Read endnote 1"
                      onClick={followNote}
                    >
                      <span data-note-open="" data-note-close="">
                        1
                      </span>
                    </button>
                    {WALDEN_PAGE.marbles}
                    <Marked ink="blue" id="phone-b">
                      {WALDEN_PAGE.blue}
                    </Marked>
                    {WALDEN_PAGE.after}
                    {WALDEN_PAGE.rest}
                  </p>
                </PenText>
              )}
              <p
                aria-live="polite"
                className="absolute inset-x-0 bottom-10 text-center font-numeric text-xs text-muted-foreground"
              >
                {note ? 262 : WALDEN_PAGES.current}
              </p>
              {note && (
                <ReturnRibbon
                  covered={false}
                  ribbon={{ page: WALDEN_PAGES.current, left: true, run: followNote }}
                />
              )}
            </div>
          )}
          {view === "tools" && <BookTools />}
        </div>
      </div>
    </Tile>
  );
}
