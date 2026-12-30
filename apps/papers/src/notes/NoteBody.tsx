import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { longNoteLength, noteContent, originalMatches } from "./render";
import { attachmentPictures, type DraftImage } from "./attachments";
import { decorate } from "./embeds";
import { showFigures } from "./figures";
import { FileDown, Link2, Pencil } from "lucide-react";
import { routeTo, usePapers } from "../context";
import type { Note, FileRef } from "../model";
import { attribution, noteText } from "../Marginalia";
import { download, IconButton, Modal } from "../ui";
import { message } from "../library";

export function NoteBody({
  note,
  source,
  paperId,
  drafts,
}: {
  note?: Note;
  source?: string;
  paperId: string;
  drafts?: Map<string, DraftImage>;
}) {
  const { library, data } = usePapers();
  const host = useRef<HTMLDivElement>(null);
  const [image, zoom] = useState<string>();
  const [status, report] = useState("");
  const { editions, available } = data;
  const pictures = useMemo(() => attachmentPictures(editions, paperId), [editions, paperId]);
  // File sync publishes a fresh availability map for each batch.
  // Keep the DOM, reading selection and zoom on unrelated transfers.
  const media = [note?.original, note?.fullText, ...pictures.values()]
    .map((f) => (f ? f.id + ":" + available.has(f.id) : ""))
    .join("/");
  const read = useEffectEvent(() => ({ note, available }));
  useEffect(() => {
    const { note, available } = read();
    const root = host.current!;
    const urls: string[] = [];
    let active = true;
    let release: (() => void) | undefined;
    const fallback = note ? noteText(note) : (source ?? "");
    root.dataset.ready = "false";
    if (note || !root.childNodes.length) root.textContent = fallback;
    async function draw() {
      const text = note?.fullText
        ? await (await library.file(note.fullText)).text()
        : (note?.body ?? source ?? "");
      let raw = note ? noteText(note, text) : text;
      let html = false;
      if (
        note?.origin?.app === "Zotero" &&
        !note.markdown &&
        note.original &&
        available.has(note.original.id)
      ) {
        const original = await (await library.file(note.original)).text();
        if (originalMatches(original, text)) {
          raw = original;
          html = true;
        }
      }
      const images = new Map<string, string>();
      let pending = 0;
      for (const [key, file] of pictures) {
        if (!raw.includes(key)) continue;
        if (!available.has(file.id)) {
          pending++;
          continue;
        }
        const blob = await library.file(file);
        if (!active) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        images.set(key, url);
      }
      if (!active) return;
      const fragment = noteContent(raw, images, html);
      // Keep the full sanitized document available for search and selection.
      // Estimate paragraph height until the browser first lays it out.
      const long = raw.length >= longNoteLength && fragment.childElementCount > 100;
      root.toggleAttribute("data-long", long);
      if (long) {
        // Estimate each paragraph separately at ~64 characters per line in
        // the 36em reading column to keep long jumps close to their target.
        for (const paragraph of fragment.children) {
          if (!(paragraph instanceof HTMLParagraphElement)) continue;
          const lines = Math.max(1, Math.ceil(paragraph.textContent.length / 64));
          paragraph.style.setProperty("--note-paragraph-size", lines + "lh");
        }
      }
      release?.();
      if (fragment.childNodes.length || !raw) root.replaceChildren(fragment);
      else root.textContent = text;
      const embeds = decorate(root);
      const figures = showFigures(root, { library, paperId, drafts });
      release = () => {
        embeds();
        figures?.();
      };
      if (
        pending ||
        (note?.origin?.app === "Zotero" &&
          !note.markdown &&
          note.original &&
          !available.has(note.original.id))
      )
        report("Some original formatting or images haven’t downloaded yet.");
      if (!pending && (!note?.original || note.markdown || available.has(note.original.id)))
        report("");
      if (!root.textContent?.trim() && !root.querySelector("img") && note) {
        root.textContent = "Empty note";
        root.dataset.empty = "true";
      } else delete root.dataset.empty;
      root.dataset.ready = "true";
    }
    void draw().catch((e) => {
      if (!active) return;
      root.textContent = fallback;
      report(message(e));
    });
    return () => {
      active = false;
      release?.();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [
    library,
    note?.id,
    note?.body,
    note?.origin?.app,
    note?.markdown,
    source,
    pictures,
    media,
    paperId,
    drafts,
  ]);
  return (
    <>
      <div
        className="note-prose prose"
        ref={host}
        onFocus={(e) => {
          const target = e.target;
          if (!e.currentTarget.hasAttribute("data-long") || !target.matches("a:focus-visible"))
            return;
          // A tab jump reveals nearby paragraphs over several frames. Keep
          // the link visible during that layout, then allow free scrolling.
          const anchor = new ResizeObserver(() => {
            if (document.activeElement === target)
              target.scrollIntoView({ block: "nearest", inline: "nearest" });
          });
          anchor.observe(e.currentTarget);
          setTimeout(() => anchor.disconnect(), 150);
        }}
        onClick={(e) => {
          if (e.target instanceof HTMLImageElement && e.target.src && !e.target.closest("a")) {
            zoom(e.target.src);
          }
        }}
      />
      {note && data.noteIssues.has(note.id) && (
        <p role="alert" className="note-warning">
          {data.noteIssues.get(note.id)}
        </p>
      )}
      {status && (
        <p className="note-warning" role="status">
          {status}
        </p>
      )}
      {image && (
        <Modal title="Note image" close={() => zoom(undefined)} className="note-lightbox">
          <img alt="Note attachment" src={image} />
        </Modal>
      )}
    </>
  );
}

export function NotePage({ note, edit, scale }: { note: Note; edit: () => void; scale: number }) {
  const { library, run } = usePapers();
  return (
    <div className="article-scroll note-page" key={note.id}>
      <article className="article" style={{ fontSize: 19 * scale + "px" }}>
        <div className="note-byline">
          <span title={new Date(note.createdAt).toLocaleString()}>{attribution(note)}</span>
          {note.original && (
            <IconButton
              label="Download source note"
              onClick={() =>
                void run(library.file(note.original!).then((f) => download(f, note.original!.name)))
              }
            >
              <FileDown />
            </IconButton>
          )}
          <IconButton
            label="Copy note link"
            onClick={() =>
              void run(
                navigator.clipboard.writeText(
                  new URL(routeTo(note.paperId, note), location.href).href,
                ),
                "Link copied",
              )
            }
          >
            <Link2 />
          </IconButton>
          <button className="quiet" onClick={edit} aria-label="Write in this note">
            <Pencil /> Edit
          </button>
        </div>
        <NoteBody note={note} paperId={note.paperId} />
      </article>
    </div>
  );
}

export function Picture({ file }: { file: FileRef }) {
  const { library, data } = usePapers();
  const [url, set] = useState("");
  const ready = data.available.has(file.id);
  useEffect(() => {
    if (!ready) return;
    let active = true,
      src = "";
    void library
      .file(file)
      .then((blob) => {
        if (active) {
          src = URL.createObjectURL(blob);
          set(src);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [library, file, ready]);
  return (
    <figure className="reader-picture">
      {url ? <img alt={file.name} src={url} /> : "Waiting for image…"}
      <figcaption>{file.name}</figcaption>
    </figure>
  );
}
