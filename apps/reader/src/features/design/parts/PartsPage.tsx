import { Bento } from "../bento";
import { CoversTile, EmptyPageTile, PromptTile } from "./BookTiles";
import { ControlsTile } from "./ControlsTile";
import { HeroTile } from "./HeroTile";
import {
  GreysTile,
  InksTile,
  LightDarkTile,
  PaperTile,
  SignatureTile,
} from "./PaletteTiles";
import { PenTile } from "./PenTile";
import { PhoneTile } from "./PhoneTile";
import { SheetsTile } from "./SheetsTile";
import { MotionTile, NumbersTile, PageRulerTile } from "./TimeTiles";
import { MarksTile, TypeTile } from "./TypeTiles";

/**
 * Parts: Reader's core components as a bento, each the real component on
 * sample data. On a wide window each tile takes its place on the board;
 * narrower, they flow in the order written: the head of the page and the
 * pen first, then the rest as the board reads.
 */
export function PartsPage() {
  return (
    <Bento>
      <HeroTile />
      <PenTile />
      <PhoneTile />
      <InksTile />
      <PaperTile />
      <GreysTile />
      <LightDarkTile />
      <SignatureTile />
      <TypeTile />
      <MarksTile />
      <ControlsTile />
      <MotionTile />
      <PageRulerTile />
      <NumbersTile />
      <SheetsTile />
      <PromptTile />
      <CoversTile />
      <EmptyPageTile />
    </Bento>
  );
}
