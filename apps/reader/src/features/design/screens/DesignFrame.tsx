import { useFrameSelection } from "@workbench/elements/frames";
import type { ComponentType } from "react";
import { useParams } from "react-router-dom";
import type { SpecimenId } from "./frames";
import { CHROME_STATES, ChromeSpecimen } from "./specimens/ChromeSpecimen";
import { SHEET_STATES, SheetsSpecimen } from "./specimens/SheetsSpecimen";
import { TOAST_STATES, ToastSpecimen } from "./specimens/ToastSpecimen";

type Specimen = {
  states: readonly { id: string; label: string }[];
  Component: ComponentType<{ state: string; nonce: number }>;
};

/** Parts of the Reader on a still page, each in its states. */
export const SPECIMENS: Record<SpecimenId, Specimen> = {
  chrome: { states: CHROME_STATES, Component: ChromeSpecimen },
  sheets: { states: SHEET_STATES, Component: SheetsSpecimen },
  feedback: { states: TOAST_STATES, Component: ToastSpecimen },
};

/**
 * A specimen alone in a Design frame: the Reader's chrome, sheets or
 * feedback on a still page. The page changes its state with a message, so
 * a change does not reload the frame. A screen's frame runs the app's own
 * page instead (frame/boot.tsx), so it does not come here.
 */
export function DesignFrame() {
  const { frameId } = useParams();
  const specimen =
    frameId && Object.hasOwn(SPECIMENS, frameId)
      ? SPECIMENS[frameId as SpecimenId]
      : undefined;
  const selection = useFrameSelection(specimen?.states[0]?.id ?? "");
  if (!specimen)
    return (
      <p className="p-6 text-sm text-muted-foreground">
        No screen named “{frameId}”.
      </p>
    );
  return <specimen.Component state={selection.state} nonce={selection.nonce} />;
}
