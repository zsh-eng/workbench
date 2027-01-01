import { NativeEdits, type Replacement } from "../editor/native-edits";
import type { EditorView } from "@codemirror/view";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { appleWriteAtPoint, appleWriting } from "../design/platform";
import { displayName } from "../vault/records";
import { localBlockImage } from "@workbench/markdown-live/rich/media";
import type { Controller } from "./controller";

type Packet = {
  session: string;
  sequence: number;
  edits: Replacement[];
  length: number;
  start: number;
  end: number;
  final?: string;
  caretY?: number;
  link?: { target: string; syntax: "markdown" | "wiki" };
};
type Reply = "saved" | "retry" | "stale";
type Host = Window & {
  damaiWrite?: (packet: Packet) => Promise<Reply>;
  damaiFinishWriting?: (session: string) => void;
};

// Retain just the last receipt. A sequence number alone cannot prove
// that a retried packet is the one which reached the journal, especially
// if Done requires a stronger checkpoint than an ordinary keystroke.
function sameBatch(a: Packet, b: Packet) {
  return (
    a.length === b.length &&
    a.start === b.start &&
    a.end === b.end &&
    a.final === b.final &&
    a.caretY === b.caretY &&
    a.link?.syntax === b.link?.syntax &&
    a.link?.target === b.link?.target &&
    a.edits.length === b.edits.length &&
    a.edits.every(({ from, removed, inserted }, i) => {
      const edit = b.edits[i];
      return from === edit?.from && removed === edit.removed && inserted === edit.inserted;
    })
  );
}

// CodeMirror may not have observed a long-press text selection before
// the user activates Edit in the native menu. Read that selection while
// the original Markdown decorations are still mounted.
function launchRange(view: EditorView, direct: boolean, at?: number) {
  let { from, to } = view.state.selection.main;
  if (at !== undefined) {
    from = to = at;
  } else if (direct) {
    const selection = view.dom.ownerDocument.getSelection();
    if (selection && !selection.isCollapsed && selection.rangeCount) {
      const range = selection.getRangeAt(0);
      if (view.contentDOM.contains(range.commonAncestorContainer)) {
        from = view.posAtDOM(range.startContainer, range.startOffset);
        to = view.posAtDOM(range.endContainer, range.endOffset);
      }
    }
  }
  const { anchor: start, head: end } = safeSelection(view.state.doc, from, to);
  const rect = direct && view.coordsAtPos(start);
  const y = rect ? (rect.top + rect.bottom) / 2 : -1;
  return { start, end, ...(y >= 0 && y < window.innerHeight ? { caretY: y } : {}) };
}

// Carry over just the visible standalone local images. WebKit has already
// resolved and decoded these, including sandboxed SVG. Never send URLs or
// original files, run another lookup or hold up opening on a network request.
function visibleImages(view: EditorView) {
  const pictures = [];
  for (const root of view.contentDOM.querySelectorAll<HTMLElement>(".dm-block.dm-embed-preview")) {
    const image = root.querySelector("img");
    if (!image?.complete || !localBlockImage(image) || !image.naturalWidth || !image.naturalHeight)
      continue;
    const box = image.getBoundingClientRect();
    if (
      box.bottom <= 0 ||
      box.top >= window.innerHeight ||
      box.width < 1 ||
      box.height < 1 ||
      box.width > 1024 ||
      box.height > 720
    )
      continue;
    try {
      const line = view.state.doc.lineAt(view.posAtDOM(root));
      if (line.length > 2048 || !line.text.startsWith("![")) continue;
      const { naturalWidth: w, naturalHeight: h } = image;
      const scale = Math.min(
        1,
        (box.width * 2) / w,
        (box.height * 2) / h,
        960 / Math.max(w, h),
        Math.sqrt(160000 / (w * h)),
      );
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(w * scale));
      canvas.height = Math.max(1, Math.floor(h * scale));
      const context = canvas.getContext("2d");
      if (!context) continue;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/png");
      const header = "data:image/png;base64,";
      if (!url.startsWith(header) || url.length > 900000) continue;
      pictures.push({
        from: line.from,
        to: line.to,
        width: box.width,
        height: box.height,
        png: url.slice(header.length),
      });
      if (pictures.length === 2) break;
    } catch {
      // A stale widget or tainted canvas leaves ordinary, editable Markdown.
    }
  }
  return pictures;
}

// Called only from the signed app's local main frame. There is one
// session per window and one outstanding batch. Lost replies are safe
// to retry: the edit is applied to the shared buffer just once.
export async function writeOnPhone(c: Controller, at?: number) {
  const direct = appleWriteAtPoint(),
    bridge = direct ?? appleWriting(),
    host = window as Host;
  const { w, view } = c,
    entry = w.current,
    settings = w.state.settings;
  const { id: pane, current: tab } = w.pane;
  const target = c.views.get(pane);
  const mounted = () =>
    w.pane.id === pane &&
    w.pane.current === tab &&
    c.views.get(pane) === target &&
    target?.file === entry?.id &&
    target?.tab === tab &&
    target.view === view;
  if (
    !bridge ||
    host.damaiWrite ||
    !entry ||
    entry.deleted ||
    entry.kind !== "note" ||
    !view ||
    !mounted() ||
    view.composing ||
    w.state.journal ||
    w.state.drawer ||
    w.state.layer
  )
    return;
  if (view.state.readOnly) throw Error("Leave reading mode to write.");
  const buffer = w.documents.get(entry);
  const doc = buffer.doc;
  if (!view.state.doc.eq(doc)) throw Error("Wait for the note to finish opening.");
  const text = doc.toString();
  if (!text.isWellFormed()) throw Error("Finish composing before editing this note.");
  const initial = launchRange(view, !!direct, at);
  const session = crypto.randomUUID();
  let projection = new NativeEdits(doc);
  let applying = false,
    applied: Packet | undefined,
    saved = 0,
    closed = false;
  let pending: Promise<Reply> | undefined;
  let follow: Packet["link"];
  const observe = w.documents.observeChanges((file, change) => {
    if (file === entry.id && !applying) projection = projection.receive(change);
  });
  const finish = (key: string) => {
    if (key !== session || closed) return;
    closed = true;
    observe();
    delete host.damaiWrite;
    delete host.damaiFinishWriting;
    if (follow && mounted())
      void c.follow(entry, follow.target, follow.syntax, false).catch(w.error);
  };
  const ready = () =>
    !closed &&
    w.current?.id === entry.id &&
    !w.current.deleted &&
    mounted() &&
    !view.state.readOnly &&
    view.state.doc.eq(buffer.doc);
  async function apply(packet: Packet): Promise<Reply> {
    const { sequence, edits, length, start, end, final } = packet;
    if (!ready() || !view) return "stale";
    if (!projection.complete) return "retry";
    if (sequence !== applied?.sequence) {
      const { next, changes } = projection.apply(edits, length);
      if (final !== undefined && next.visible.toString() !== final) return "stale";
      const selection = next.selection(start, end);
      if (!selection) return "stale";
      if (!changes.empty) {
        const result = changes.apply(buffer.doc);
        applying = true;
        try {
          view.dispatch({ changes, selection, userEvent: "input.native" });
        } finally {
          applying = false;
        }
        if (!buffer.doc.eq(result)) return "stale";
      }
      projection = next;
      applied = packet;
    }
    try {
      if (final === undefined) await buffer.journaled();
      else await buffer.flush();
    } catch {
      return "retry";
    }
    if (!ready()) return "stale";
    if (final !== undefined) {
      const selection = projection.selection(start, end);
      if (!selection) return "stale";
      const unchanged =
        direct && initial.start === start && initial.end === end && doc.eq(buffer.doc);
      view.dispatch({ selection, scrollIntoView: !unchanged });
      // Align the return with the native caret only for changed notes or
      // moved selections. Image and diagram heights differ in the reader.
      const y = packet.caretY;
      if (direct && !unchanged && y !== undefined && !packet.link) {
        const current = view.state;
        view.requestMeasure({
          read(v) {
            if (
              !mounted() ||
              current.doc !== v.state.doc ||
              !current.selection.eq(v.state.selection)
            )
              return;
            const rect = v.coordsAtPos(selection.anchor);
            const clip = v.scrollDOM.getBoundingClientRect();
            if (rect && y >= clip.top + 64 && y <= clip.bottom - 72)
              return v.scrollDOM.scrollTop + (rect.top + rect.bottom) / 2 - y;
          },
          write(top, v) {
            if (top !== undefined && mounted()) v.scrollDOM.scrollTop = top;
          },
        });
      }
      follow = packet.link;
    }
    saved = sequence;
    return "saved";
  }
  host.damaiFinishWriting = finish;
  host.damaiWrite = async (packet) => {
    if (
      !packet ||
      packet.session !== session ||
      !Number.isSafeInteger(packet.sequence) ||
      packet.sequence < 1 ||
      !Array.isArray(packet.edits) ||
      (packet.caretY !== undefined &&
        (!Number.isFinite(packet.caretY) || packet.final === undefined)) ||
      (packet.link !== undefined &&
        (!packet.link ||
          typeof packet.link.target !== "string" ||
          packet.final === undefined ||
          (packet.link.syntax !== "markdown" && packet.link.syntax !== "wiki")))
    )
      return "stale";
    if (packet.sequence === applied?.sequence) {
      if (!sameBatch(applied, packet)) return "stale";
      if (saved === packet.sequence) return "saved";
    } else if (applied?.final !== undefined || packet.sequence <= saved) return "stale";
    if (pending || packet.sequence !== saved + 1) return "retry";
    pending = apply(packet);
    try {
      return await pending;
    } catch {
      return "stale";
    } finally {
      pending = undefined;
    }
  };
  try {
    const images = direct && settings.live ? visibleImages(view) : [];
    const opened = await bridge.postMessage({
      ...(images.length ? { images } : {}),
      session,
      title: displayName(entry.path),
      text,
      ...initial,
      font: settings.font,
      size: settings.fontSize,
      lineHeight: settings.lineHeight,
      live: settings.live,
      dark: document.documentElement.dataset.theme === "dark",
      spellcheck: settings.spellcheck,
    });
    if (!opened) throw Error("Couldn’t open the note for editing.");
  } catch (error) {
    finish(session);
    throw error;
  }
}
