import { Bento } from "../bento";
import { CoversTile } from "./BookTiles";
import { ControlsTile } from "./ControlsTile";
import { HeroTile } from "./HeroTile";
import { GreysTile, InksTile, LightDarkTile, PaperTile, SignatureTile } from "./PaletteTiles";
import { NoticesTile } from "./NoticesTile";
import { PenTile } from "./PenTile";
import { PhoneTile } from "./PhoneTile";
import { SheetsTile } from "./SheetsTile";
import { MotionTile, NumbersTile, PageRulerTile } from "./TimeTiles";
import { MarksTile, TypeTile } from "./TypeTiles";

/**
 * Parts: Reader's core components as a bento, each the real component on
 * sample data. On a wide window each tile takes its place on the board;
 * narrower, they flow in the order written: books and reading first.
 */
export function PartsPage() {
  return (
    <Bento>
      <HeroTile />
      <CoversTile />
      <PhoneTile />
      <NoticesTile />
      <PenTile />
      <InksTile />
      <PaperTile />
      <GreysTile />
      <LightDarkTile />
      <SignatureTile />
      <TypeTile />
      <MarksTile />
      <ControlsTile />
      <MotionTile />
      <NumbersTile />
      <SheetsTile />
      <PageRulerTile />
    </Bento>
  );
}
