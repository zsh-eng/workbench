import { EditorView } from "@codemirror/view";
import type { Library } from "../library";
import type { Media } from "./figures";
import { labelPrefix } from "./text";
import { MAX_FILE } from "../files";
import { raster, type DraftImage } from "./attachments";

export function insertImages(
  view: EditorView,
  files: File[],
  drafts: Map<string, DraftImage>,
  at?: number,
) {
  if (!files.length) return;
  if (files.some((file) => !raster.includes(file.type) || !file.size))
    throw Error("Choose a PNG, JPEG, WebP or GIF image.");
  if (files.some((file) => file.size > MAX_FILE)) throw Error("Images must be 100 MiB or smaller.");
  const { from, to } = at === undefined ? view.state.selection.main : { from: at, to: at };
  const entries = files.map((file) => {
    const id = "image-" + crypto.randomUUID();
    const name = file.name || "Image";
    const label =
      labelPrefix(
        name
          .replace(/\.[^.]+$/, "")
          .replace(/[\r\n\\`*_[\]<>~$]/g, " ")
          .trim(),
        90,
      ) || "Image";
    return {
      file: { id, name, blob: file.slice(0, file.size, file.type) },
      markdown: "![" + label + "](papers-image:" + id + ")",
    };
  });
  const line = view.state.doc.lineAt(from);
  const before =
    from === 0
      ? ""
      : line.from === from
        ? view.state.sliceDoc(Math.max(0, from - 2), from) === "\n\n"
          ? ""
          : "\n"
        : "\n\n";
  const insert = before + entries.map((x) => x.markdown).join("\n\n") + "\n\n";
  for (const { file } of entries) drafts.set(file.id, file);
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: "input.paste",
  });
  view.focus();
}

// An unsaved cut can move straight to a second note. Keep the last
// transfer in this library's tab only. Never put image bytes, object URLs
// or private keys onto the system clipboard with the Markdown.
const clipboard = new WeakMap<Library, DraftImage[]>();
export function imageInput(
  add: (files: File[], pos?: number) => void,
  { library, drafts }: Media,
  notice: (value: string) => void,
) {
  function remember(_event: ClipboardEvent, view: EditorView) {
    clipboard.delete(library);
    if (!drafts?.size) return false;
    const { from, to } = view.state.selection.main;
    const text = from === to ? view.state.doc.lineAt(from).text : view.state.sliceDoc(from, to);
    const items = Array.from(drafts.values()).filter((image) =>
      text.includes("papers-image:" + image.id),
    );
    if (items.length) {
      clipboard.set(library, items);
      notice("Until saved, image links can only be pasted in this tab.");
    }
    return false;
  }
  return EditorView.domEventHandlers({
    copy: remember,
    cut: remember,
    paste(event, view) {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.some((file) => file.type.startsWith("image/"))) {
        const items = clipboard.get(library);
        if (!items?.length || !drafts) return false;
        const raw = event.clipboardData?.getData("text/plain") ?? "";
        let source = raw;
        for (const image of items) {
          const link = "papers-image:" + image.id;
          if (!source.includes(link) || drafts.has(image.id)) continue;
          const id = "image-" + crypto.randomUUID();
          drafts.set(id, { ...image, id });
          source = source.replaceAll(link, "papers-image:" + id);
        }
        if (raw === source) return false;
        event.preventDefault();
        view.dispatch({
          ...view.state.replaceSelection(source),
          userEvent: "input.paste",
          scrollIntoView: true,
        });
        notice("Saved images stay in the paper’s files even if you remove the link.");
        return true;
      }
      event.preventDefault();
      add(files);
      return true;
    },
    dragover(event) {
      if (
        !Array.from(event.dataTransfer?.items ?? []).some(
          (x) => x.kind === "file" && x.type.startsWith("image/"),
        )
      )
        return false;
      event.preventDefault();
      return true;
    },
    drop(event, view) {
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.some((file) => file.type.startsWith("image/"))) return false;
      event.preventDefault();
      event.stopPropagation();
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      add(files, pos ?? undefined);
      return true;
    },
  });
}
