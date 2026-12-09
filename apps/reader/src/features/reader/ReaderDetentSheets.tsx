import {
  DetentSheet,
  type DetentSheetSnapPoint,
} from "@/components/ui/detent-sheet";
import { useState, type ReactNode } from "react";
import type { ReaderSheetId } from "./types";

interface ReaderSheetPage {
  title: string;
  snapPoints?: DetentSheetSnapPoint[];
  height?: "content" | "tall";
  /** Holds its height for content that changes (DetentSheet's `fit`). */
  fit?: boolean;
  /** Opens over Reader tools. Otherwise it takes the place of the tools. */
  stacks: boolean;
  /** Dims the page under the sheet. */
  dim: boolean;
  /** No title row; the content scrolls under the bar (DetentSheet's `bare`). */
  bare?: boolean;
}

/**
 * The medium detent every list shares: a little over half the screen, so
 * lists stacked over Reader tools open with the same top edge and the page
 * shows above them. A shorter list fits its content instead.
 */
export const MEDIUM_DETENT = "min(55dvh, 100%)";

type DetentSheetPageId = Exclude<ReaderSheetId, "notes">;

/**
 * How each Reader sheet rests. Menus fit their content. Lists open at the
 * medium detent and drag up to full height. Appearance takes the place of
 * Reader tools, fits its tab, and does not dim, so the page stays in view
 * while it changes.
 *
 * The mobile Notebook (`"notes"`) is rendered as the full-screen pushed
 * `MobileStreamNotebook` in `ReaderNotes` rather than a detent sheet.
 */
const READER_SHEET_PAGES: Record<DetentSheetPageId, ReaderSheetPage> = {
  tools: { title: "Reader tools", stacks: false, dim: true },
  contents: {
    title: "Contents",
    snapPoints: [MEDIUM_DETENT],
    stacks: true,
    dim: true,
    bare: true,
  },
  settings: { title: "Appearance", stacks: false, dim: false },
  // Results stream in under the field, so search keeps its full height
  // and rests at the medium detent below it.
  search: {
    title: "Search book",
    snapPoints: [MEDIUM_DETENT],
    height: "tall",
    stacks: true,
    dim: true,
    bare: true,
  },
  "book-actions": { title: "Reading status", stacks: true, dim: true },
  // A long read has many days: it opens at the medium detent and scrolls.
  history: {
    title: "History",
    snapPoints: [MEDIUM_DETENT],
    height: "tall",
    stacks: true,
    dim: true,
    bare: true,
  },
};

const PAGES = (Object.keys(READER_SHEET_PAGES) as DetentSheetPageId[]).filter(
  (page) => page !== "tools",
);

/**
 * The phone Reader's sheets on React Aria's Sheet, one sheet per page. A
 * page that stacks opens over Reader tools, and Back or a swipe down returns
 * to the tools. Other pages, and pages opened directly, stand alone.
 */
export function ReaderDetentSheets({
  activeSheet,
  onOpenSheet,
  onCloseSheet,
  renderPage,
}: {
  activeSheet: ReaderSheetId | null;
  onOpenSheet: (sheet: ReaderSheetId) => void;
  onCloseSheet: () => void;
  renderPage: (page: ReaderSheetId) => ReactNode;
}) {
  // Mobile Notebook is a full-screen pushed overlay; dismiss detent sheets when it opens.
  const sheet: DetentSheetPageId | null =
    activeSheet === "notes" ? null : activeSheet;
  // The lowest open sheet. Pages stack only over Reader tools.
  const [root, setRoot] = useState<DetentSheetPageId | null>(sheet);
  const [previous, setPrevious] = useState<DetentSheetPageId | null>(sheet);
  if (previous !== sheet) {
    setPrevious(sheet);
    if (
      sheet !== null &&
      (previous === null || !READER_SHEET_PAGES[sheet].stacks)
    )
      setRoot(sheet);
  }
  const stacked = root === "tools";

  return (
    <>
      <DetentSheet
        isOpen={stacked && sheet !== null}
        onOpenChange={(open) => {
          if (!open) onCloseSheet();
        }}
        title={READER_SHEET_PAGES.tools.title}
        // The book heads Reader tools in place of its title.
        titleHidden
      >
        {renderPage("tools")}
      </DetentSheet>
      {PAGES.map((page) => {
        const { title, snapPoints, height, fit, dim, bare } =
          READER_SHEET_PAGES[page];
        const close = stacked ? () => onOpenSheet("tools") : onCloseSheet;
        return (
          <DetentSheet
            key={page}
            isOpen={sheet === page}
            onOpenChange={(open) => {
              if (!open) close();
            }}
            title={title}
            snapPoints={snapPoints}
            height={height}
            fit={fit}
            dim={dim}
            bare={bare}
            stacked={stacked}
            onBack={stacked ? close : undefined}
            backLabel="Back to reader tools"
          >
            {renderPage(page)}
          </DetentSheet>
        );
      })}
    </>
  );
}
