import { SURFACE_TITLE_TYPE } from "@/components/type-voices";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChevronLeft } from "lucide-react";
import {
  SheetFitHeight,
  sheetPlacement,
  useSheetBody,
  useSheetForm,
} from "@workbench/elements/sheet-body";
import { SPRINGS, type Spring } from "@workbench/elements/spring";
import "@workbench/elements/sheet.css";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Heading } from "react-aria-components/Dialog";
import {
  Sheet,
  SheetBackdrop,
  SheetContent,
  SheetOverlay,
} from "react-aria-components/Sheet";
import "./detent-sheet.css";

export type DetentSheetSnapPoint = number | string;

/**
 * The spring that opens, closes and changes the detent of every sheet below
 * it: UIKit's sheet spring by default. `null` leaves those moves to the
 * browser's smooth scrolling, for comparison in Design ideas.
 */
export const SheetSpringContext = createContext<Spring | null>(SPRINGS.sheet);

export interface DetentSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
  /**
   * Visible heights where the sheet rests, smallest first: pixels, or a
   * percentage of the sheet. The sheet opens at the first and can always be
   * dragged to its full height. Omit them for a sheet that fits its content.
   *
   * The phone keyboard would cover a lower detent, so a sheet with detents
   * opens at full height when its page names a field to focus
   * (`data-sheet-autofocus`), rises to full height when a field takes focus,
   * returns to its detent when the field lets go, and puts the keyboard
   * away when it is dragged lower.
   */
  snapPoints?: DetentSheetSnapPoint[];
  /** "content" fits the content; "tall" takes the screen below the inset. */
  height?: "content" | "tall";
  /**
   * Holds the sheet's height for its content (fitSheetHeight): the height
   * follows the content without chasing its animations, and space the
   * content frees shows at its `[data-sheet-slack]`. On by default for a
   * sheet without detents. A sheet with detents whose content changes, as
   * the Notebook's does, turns it on; a sheet that fills with its own
   * scrolling list, as Contents does, leaves it off.
   */
  fit?: boolean;
  /** Opens over another sheet: the lower sheet steps back and stays. */
  stacked?: boolean;
  /** Shows a back button that closes this sheet. */
  onBack?: () => void;
  backLabel?: string;
  /** Dims the page under the sheet. Detent sheets dim only at full height. */
  dim?: boolean;
  /**
   * The content heads the sheet itself, as Reader tools' book does: the
   * title names the sheet for a screen reader alone.
   */
  titleHidden?: boolean;
  /**
   * No title row, as Apple's sheets have none: the title names the sheet for
   * a screen reader alone. Back floats beside the handle, and the content
   * scrolls under them, fading out. A page can put its own controls in the
   * row beside Back with `SheetBar`, as Apple Maps puts its search field,
   * and a row under them, as iOS pins scope buttons.
   */
  bare?: boolean;
  children: ReactNode;
}

/** Where a bare sheet's page puts its controls: nodes in the sheet's bar. */
interface SheetBarSlots {
  row: HTMLElement;
  below: HTMLElement;
}

const SheetBarContext = createContext<SheetBarSlots | null>(null);

/**
 * A bare sheet's own controls, such as a field and a menu, in the row beside
 * Back at the sheet's top, and `below` it a row the sheet's width, as iOS
 * pins scope buttons under a search field. Outside a bare sheet it renders
 * nothing. They mount with the page, so a field there can take focus as the
 * sheet opens.
 */
export function SheetBar({
  below,
  children,
}: {
  below?: ReactNode;
  children: ReactNode;
}) {
  const slots = useContext(SheetBarContext);
  if (!slots) return null;
  return (
    <>
      {createPortal(children, slots.row)}
      {below && createPortal(below, slots.below)}
    </>
  );
}

/**
 * The bar's height, for the content to start below it and scroll under it:
 * `--sheet-bar-space` on the sheet's content.
 */
function measureBar(node: HTMLDivElement | null) {
  const content = node?.parentElement;
  if (!node || !content) return;
  const measure = () =>
    content.style.setProperty("--sheet-bar-space", `${node.offsetHeight}px`);
  // At once, so the content starts below the bar in its first frame.
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => observer.disconnect();
}

/**
 * A bottom sheet on React Aria's Sheet. The browser's own scrolling moves
 * it, so a drag follows the finger, rests on detents, and keeps momentum.
 * On an iPad it takes UIKit's form layout (`sheetPlacement`): centred
 * without detents, on the bottom edge at a form sheet's width with them.
 * Opening, closing and a new detent run UIKit's sheet spring
 * (`SheetSpringContext`). Below full height it floats, inset from the
 * screen's edges, and it meets them at full height; its height follows its
 * content as "Sheet behaviour" in packages/elements/docs/MOTION.md
 * describes. Sheets opened over it stack, and it steps back.
 *
 * The sheet is modal: the rest of the page turns inert, focus stays inside,
 * and a press outside closes it. Menus, dialogs and toasts render elsewhere
 * in the document, so they mark themselves as React Aria's top layer
 * (`data-react-aria-top-layer`), which the sheet leaves usable.
 */
export function DetentSheet({
  isOpen,
  onOpenChange,
  title,
  snapPoints,
  height = "content",
  fit,
  stacked = false,
  onBack,
  backLabel = "Back",
  dim = true,
  titleHidden = false,
  bare = false,
  children,
}: DetentSheetProps) {
  const hasDetents = !!snapPoints?.length;
  const fits = height === "content" && (fit ?? !hasDetents);
  // React Aria opens a sheet at its first detent. Full height goes first
  // when the page will focus a field, and the others stay below it.
  const [opensFull, setOpensFull] = useState(false);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) setOpensFull(false);
  }
  const detents =
    hasDetents && opensFull ? ["100%", ...snapPoints] : snapPoints;
  const form = useSheetForm();
  // The bar's slot exists before the page renders into it, and joins the
  // bar when the bar mounts: before the page's own layout effects run.
  const [barSlots] = useState<SheetBarSlots>(() => {
    const row = document.createElement("div");
    row.className = "reader-sheet-bar-slot";
    const below = document.createElement("div");
    below.className = "reader-sheet-bar-below";
    return { row, below };
  });
  const attachBarSlots = useCallback(
    (controls: HTMLDivElement | null) => {
      if (!controls) return;
      controls.appendChild(barSlots.row);
      controls.insertAdjacentElement("afterend", barSlots.below);
      return () => {
        barSlots.row.remove();
        barSlots.below.remove();
      };
    },
    [barSlots],
  );
  const backButton = onBack && (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={onBack}
      aria-label={backLabel}
      className="size-8 shrink-0 rounded-full border border-border/60 bg-secondary/20"
    >
      <ChevronLeft className="size-4" />
    </Button>
  );
  return (
    <SheetOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      snapPoints={detents}
      {...sheetPlacement(form, hasDetents)}
      className="reader-sheet-overlay wb-sheet-overlay"
      // The lower sheet hides each new node outside it. A sheet marks itself
      // visible in an effect, which runs too late when a timer or an async
      // result opens it, and the sheet stays inert. React Aria never hides
      // its top layer, so a stacked sheet joins it.
      data-react-aria-top-layer={stacked || undefined}
    >
      {({ isExpanded, isExiting }) => (
        <>
          {dim && (
            <SheetBackdrop
              className="reader-sheet-backdrop"
              swipeAnimation="reader-sheet-backdrop"
              // The page dims above the highest detent below full height.
              swipeAnimationRange={
                detents?.length ? { start: detents.length - 1 } : undefined
              }
            />
          )}
          <Sheet
            className={cn(
              "reader-sheet wb-sheet",
              height === "tall" && "reader-sheet-tall",
            )}
            stackAnimation="reader-sheet-recede"
            overscrollPadding
          >
            <SheetContent
              className={cn(
                "reader-sheet-content",
                bare && "reader-sheet-bare",
              )}
            >
              {bare ? (
                <div ref={measureBar} className="reader-sheet-bar">
                  <div className="reader-sheet-handle" aria-hidden="true" />
                  <div
                    ref={attachBarSlots}
                    className="reader-sheet-bar-controls"
                  >
                    {backButton}
                  </div>
                </div>
              ) : (
                <div className="reader-sheet-handle" aria-hidden="true" />
              )}
              {titleHidden || bare ? (
                <Heading slot="title" className="sr-only">
                  {title}
                </Heading>
              ) : (
                <div className="grid h-10 shrink-0 grid-cols-[2rem_1fr_2rem] items-center gap-3 px-4">
                  {backButton ?? <div />}
                  <Heading
                    slot="title"
                    className={cn("truncate text-center", SURFACE_TITLE_TYPE)}
                  >
                    {title}
                  </Heading>
                  <div />
                </div>
              )}
              <SheetBarContext.Provider value={bare ? barSlots : null}>
                <SheetBody
                  hasDetents={hasDetents}
                  isExpanded={isExpanded}
                  isExiting={isExiting}
                  setOpensFull={setOpensFull}
                >
                  {fits ? <FitHeight>{children}</FitHeight> : children}
                </SheetBody>
              </SheetBarContext.Provider>
            </SheetContent>
          </Sheet>
        </>
      )}
    </SheetOverlay>
  );
}

/**
 * The sheet's content: its moves, its shape, and the keyboard kept clear
 * of its detents (useSheetBody). A sheet with detents whose page names a
 * field to focus opens at full height.
 */
function SheetBody({
  hasDetents,
  isExpanded,
  isExiting,
  setOpensFull,
  children,
}: {
  hasDetents: boolean;
  isExpanded: boolean;
  isExiting: boolean;
  setOpensFull: (opensFull: boolean) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const spring = useContext(SheetSpringContext);
  const focusHandlers = useSheetBody(ref, {
    hasDetents,
    isExpanded,
    isExiting,
    spring,
  });

  // The body mounts each time the sheet opens, before React Aria scrolls the
  // sheet to its first detent, so this runs once per opening.
  useLayoutEffect(() => {
    // The sheet's content, with its bar, where a page may put its field.
    const content = ref.current?.parentElement;
    if (hasDetents && content?.querySelector("[data-sheet-autofocus]"))
      setOpensFull(true);
  }, [hasDetents, setOpensFull]);

  return (
    // `data-detent-body`: what scrolls a page that has no scroller of its
    // own, once the sheet is at full height.
    <div
      ref={ref}
      className="reader-sheet-body"
      data-detent-body=""
      {...focusHandlers}
    >
      {children}
    </div>
  );
}

/** The sheet's height follows its content, on the sheet's spring. */
function FitHeight({ children }: { children: ReactNode }) {
  const spring = useContext(SheetSpringContext);
  return (
    <SheetFitHeight spring={spring ?? SPRINGS.sheet}>{children}</SheetFitHeight>
  );
}
