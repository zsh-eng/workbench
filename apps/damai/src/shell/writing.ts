import { NativeEdits, type Replacement } from "../editor/native-edits";
import { appleWriting } from "../design/platform";
import { displayName } from "../vault/records";
import type { Controller } from "./controller";

type Packet = {
  session: string;
  sequence: number;
  edits: Replacement[];
  length: number;
  start: number;
  end: number;
  final?: string;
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
    a.link?.syntax === b.link?.syntax &&
    a.link?.target === b.link?.target &&
    a.edits.length === b.edits.length &&
    a.edits.every(({ from, removed, inserted }, i) => {
      const edit = b.edits[i];
      return from === edit?.from && removed === edit.removed && inserted === edit.inserted;
    })
  );
}

// Called only from the signed app's local main frame. There is one
// session per window and one outstanding batch. Lost replies are safe
// to retry: the edit is applied to the shared buffer just once.
export async function writeOnPhone(c: Controller) {
  const bridge = appleWriting(),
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
    w.state.drawer ||
    w.state.layer
  )
    return;
  if (view.state.readOnly) throw Error("Leave reading mode to write.");
  const buffer = w.documents.get(entry);
  const doc = buffer.doc;
  if (!view.state.doc.eq(doc)) throw Error("Wait for the note to finish opening.");
  const text = doc.toString();
  if (!text.isWellFormed()) throw Error("Finish composing before opening Focus writing.");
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
      view.dispatch({ selection, scrollIntoView: true });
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
  const { from: start, to: end } = view.state.selection.main;
  try {
    const opened = await bridge.postMessage({
      session,
      title: displayName(entry.path),
      text,
      start,
      end,
      font: settings.font,
      size: settings.fontSize,
      lineHeight: settings.lineHeight,
      live: settings.live,
      dark: document.documentElement.dataset.theme === "dark",
      spellcheck: settings.spellcheck,
    });
    if (!opened) throw Error("Couldn’t open Focus writing.");
  } catch (error) {
    finish(session);
    throw error;
  }
}
