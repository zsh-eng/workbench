import { useEpubImport } from "@/features/library/use-epub-import";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { activity, startBackgroundActivity } from "@/lib/background-activity";
import { useFrameSelection } from "@workbench/elements/frames";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  SCREENS,
  type FrameStage,
  type FrameStageMessage,
  type ScreenId,
} from "../frames";
import type { FrameStart } from "./boot";
import { loadFrameBooks } from "./load";
import { putInState, type FrameTools } from "./states";

/** The page's stage, from the frame's address and then its messages. */
function useFrameStage(initial: FrameStage) {
  const [stage, setStage] = useState(initial);
  useEffect(() => {
    const receive = (event: MessageEvent<FrameStageMessage>) => {
      if (event.origin !== location.origin) return;
      if (event.source !== window.parent) return;
      if (event.data?.type !== "design:stage") return;
      setStage(event.data.stage);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  return stage;
}

/**
 * Runs in a Design frame, inside the app: it follows the page's stage and
 * puts the screen in the state the page asks for. The paper and the size
 * are the reader's own settings, kept in the frame's memory; the books are
 * the frame's database (load.ts); a state is reached as a reader reaches
 * it, with the screen's own controls (states.ts).
 */
export function FrameDriver({
  start,
  initialStage,
}: {
  start: FrameStart;
  initialStage: FrameStage;
}) {
  const stage = useFrameStage(initialStage);
  const { settings, updateSettings } = useReaderSettings();

  // The paper and the reading size, as Appearance sets them.
  useEffect(() => {
    if (settings.theme !== stage.paper) updateSettings({ theme: stage.paper });
  }, [settings.theme, stage.paper, updateSettings]);
  useEffect(() => {
    if (stage.size !== null && settings.fontSize !== stage.size)
      updateSettings({ fontSize: stage.size });
  }, [settings.fontSize, stage.size, updateSettings]);

  return start.screen ? (
    <ScreenDriver start={start} screen={start.screen} stage={stage} />
  ) : null;
}

/**
 * The screens whose states are their books, or start again with them. The
 * rest keep theirs: the Reader's open book stays open from state to state.
 */
const RESEEDED: readonly ScreenId[] = [
  "library",
  "highlights",
  "sessions",
  "arrival",
  "account",
];

/** A screen's states and books. A specimen takes its state itself. */
function ScreenDriver({
  start,
  screen,
  stage,
}: {
  start: FrameStart;
  screen: ScreenId;
  stage: FrameStage;
}) {
  const selection = useFrameSelection(start.state);
  const navigate = useNavigate();
  const { importFiles } = useEpubImport();
  const tools = useRef<FrameTools>({ importFiles });
  useEffect(() => {
    tools.current.importFiles = importFiles;
  }, [importFiles]);

  // The queue runs as it does after the app's first paint: imports need it.
  useEffect(() => startBackgroundActivity(), []);

  // A new choice or data: the books first, then the screen's own state, so
  // a state chosen again starts again. The first state's books are in from
  // the start.
  const loaded = useRef({ nonce: 0, data: start.data });
  useEffect(() => {
    let cancelled = false;
    const signal = {
      get cancelled() {
        return cancelled;
      },
    };
    void (async () => {
      const { state, nonce } = selection;
      const previous = loaded.current;
      if (
        (previous.nonce !== nonce && RESEEDED.includes(screen)) ||
        previous.data !== stage.data
      ) {
        loaded.current = { nonce, data: stage.data };
        activity.resume();
        const books = await loadFrameBooks(
          // oxlint-disable-next-line react/immutability -- The frame driver updates the live demo runtime after loading its books.
          start,
          screen,
          state,
          stage.data,
          signal,
        );
        if (cancelled) return;
        start.readerBookId = books.readerBookId;
        start.online.set(!(screen === "library" && state === "offline"));
        // Each state starts at the screen's own address.
        void navigate(
          SCREENS[screen].route.replace(
            ":book",
            books.readerBookId ?? "elements-walden",
          ),
          { replace: true },
        );
      }
      await putInState({
        screen,
        state,
        nonce,
        start,
        tools: tools.current,
        signal,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate, screen, selection, stage.data, start]);

  return null;
}
