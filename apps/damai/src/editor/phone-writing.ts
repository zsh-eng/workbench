import type { EditorView } from "@codemirror/view";
import { appleWriteAtPoint } from "../design/platform";
import type { Controller } from "../shell/controller";

const writers = new WeakMap<EditorView, (at?: number) => boolean>();

// Widget edit buttons and new-note autofocus know the source offset already.
export function editOnPhone(view: EditorView, at?: number) {
  return writers.get(view)?.(at) ?? false;
}

const interactive =
  "a,button,input,textarea,select,audio,video,img,[role=link],[role=button],[data-damai-path],.dm-preview,.cm-gutters,.cm-panels";

export function bindPhoneWriting(c: Controller, view: EditorView) {
  if (!appleWriteAtPoint()) return;
  // Warm the packaged bridge while rendering the first note. Surface an
  // import failure only when the user requests editing.
  const writer = import("../shell/writing").catch(() => undefined);
  const content = view.contentDOM;
  const active = () =>
    c.view === view &&
    content.isConnected &&
    !view.state.readOnly &&
    !view.composing &&
    !c.w.state.journal &&
    !c.w.state.layer &&
    !c.w.state.drawer &&
    !view.dom.closest("[data-note]")?.querySelector("[role=search]");
  const start = (at?: number) => {
    if (!active()) return false;
    const { doc } = view.state;
    void writer
      .then(async (loaded) => {
        const { writeOnPhone } = loaded ?? (await import("../shell/writing"));
        if (active() && view.state.doc === doc) return writeOnPhone(c, at);
      })
      .catch(c.w.error);
    return true;
  };
  writers.set(view, start);
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  const prose = (target: EventTarget | null) =>
    target instanceof Element && !target.closest(interactive);
  const selected = () => {
    const selection = content.ownerDocument.getSelection();
    return (
      selection &&
      !selection.isCollapsed &&
      (content.contains(selection.anchorNode) || content.contains(selection.focusNode))
    );
  };
  let press:
    | { id: number; x: number; y: number; time: number; top: number; left: number }
    | undefined;

  // Observe the pointer without capturing it or canceling WebKit's scroll,
  // long-press selection, or the native sidebar recognizer. Only a completed
  // click can enter TextKit. Avoid doing a text layout on every touchstart.
  content.addEventListener(
    "pointerdown",
    (e) => {
      press = undefined;
      if (!e.isPrimary || e.button !== 0 || !prose(e.target) || selected() || !active()) return;
      press = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        time: e.timeStamp,
        top: view.scrollDOM.scrollTop,
        left: view.scrollDOM.scrollLeft,
      };
    },
    options,
  );
  content.addEventListener(
    "pointermove",
    (e) => {
      if (
        press &&
        (e.pointerId !== press.id || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 9)
      )
        press = undefined;
    },
    options,
  );
  content.addEventListener(
    "pointercancel",
    () => {
      press = undefined;
    },
    options,
  );
  content.addEventListener(
    "click",
    (e) => {
      const point = press;
      press = undefined;
      if (!prose(e.target) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !active())
        return;
      if (!e.detail && !point) {
        // Assistive activation need not synthesize a pointer or coordinates.
        if (start()) e.preventDefault();
        return;
      }
      if (
        !point ||
        selected() ||
        e.timeStamp - point.time > 450 ||
        Math.hypot(e.clientX - point.x, e.clientY - point.y) > 9 ||
        Math.abs(view.scrollDOM.scrollTop - point.top) > 3 ||
        Math.abs(view.scrollDOM.scrollLeft - point.left) > 3
      )
        return;
      const at = view.posAtCoords(point, false);
      if (start(at)) e.preventDefault();
    },
    options,
  );
  content.addEventListener(
    "keydown",
    (e) => {
      if (
        e.target !== content ||
        e.key !== "Enter" ||
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey ||
        !start()
      )
        return;
      e.preventDefault();
      e.stopPropagation();
    },
    options,
  );
  return () => {
    writers.delete(view);
    controller.abort();
  };
}
