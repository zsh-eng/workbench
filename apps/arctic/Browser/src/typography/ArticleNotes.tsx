import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Highlighter, PenLine, Trash2 } from "lucide-react";
import { newAnnotation, readAnnotation, type Annotation } from "../annotations";
import { reportError, showToast, useSession } from "../state";
import type { Session } from "../sync/session";
import type { useStudyHighlights } from "./useStudyHighlights";
import "./article-notes.css";

type Marks = ReturnType<typeof useStudyHighlights>;

const blank = (url: string) =>
  newAnnotation(url, { isHighlighted: false, colour: undefined });

// Each open editor owns one serialized stream of local writes. The last
// keystroke can arrive while the previous autosave is still committing.
function draftWriter(
  session: Session,
  initial: Annotation,
  save: Marks["save"],
  status: (message: string) => void,
  fork: (id: string) => void,
) {
  let record = initial;
  let text = initial.note;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve(true);
  async function write(note: string) {
    if (note === record.note) return true;
    const latest = readAnnotation(
      session.annotations,
      "annotation/" + record.id,
    );
    if (record.note && latest?.note !== record.note) {
      // Another tab edited or removed this note. Keep both intentions.
      if (!note) return true;
      record = blank(initial.articleURL);
      fork(record.id);
      showToast("Note changed elsewhere. Saving a separate copy.");
    }
    const now = Date.now();
    if (!note) {
      const prior = record;
      await save({ ...prior, deletedAt: now, updatedAt: now });
      record = blank(initial.articleURL);
      fork(record.id);
      showToast("Note removed", {
        label: "Undo",
        run: () =>
          void save({ ...prior, updatedAt: Date.now() }).catch(reportError),
      });
    } else {
      const updated = { ...record, note, updatedAt: now };
      await save(updated);
      record = updated;
      if (text.trim() === note) status("Saved");
    }
    return true;
  }
  function flush() {
    clearTimeout(timer);
    const note = text.trim();
    pending = pending
      .then(() => write(note))
      .catch(() => {
        status("Couldn’t save");
        showToast("Couldn’t save note", {
          label: "Retry",
          run: () => void flush(),
        });
        return false;
      });
    return pending;
  }
  return {
    flush,
    change(value: string) {
      text = value;
      clearTimeout(timer);
      status("");
      // A pause after selecting and clearing text may be the middle of
      // replacing it. Commit a deletion only when the writer leaves.
      if (text.trim()) timer = setTimeout(flush, 400);
    },
  };
}

function Editor({
  item,
  save,
  close,
  fork,
}: {
  item: Annotation;
  save: Marks["save"];
  close: () => void;
  fork: (id: string) => void;
}) {
  const session = useSession();
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(item.note);
  const [status, setStatus] = useState("");
  const [closing, setClosing] = useState(false);
  const [writer] = useState(() =>
    draftWriter(session, item, save, setStatus, fork),
  );
  useEffect(() => {
    const flush = () => void writer.flush();
    const hide = () => {
      if (document.hidden) flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hide);
      flush();
    };
  }, [writer]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [draft]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.parentElement!.scrollIntoView({ block: "nearest" });
  }, []);
  async function finish(remove = false) {
    if (closing) return;
    setClosing(true);
    if (remove) writer.change("");
    if (await writer.flush()) close();
    else setClosing(false);
  }
  return (
    <div className="thought-editor">
      <textarea
        ref={field}
        aria-label="Article note"
        placeholder="What stayed with you?"
        rows={2}
        value={draft}
        readOnly={closing}
        onChange={(event) => {
          setDraft(event.target.value);
          writer.change(event.target.value);
        }}
        onBlur={() => void writer.flush()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (
            event.key === "Escape" ||
            (event.key === "Enter" && (event.metaKey || event.ctrlKey))
          ) {
            event.preventDefault();
            event.stopPropagation();
            void finish();
          }
        }}
      />
      <div className="thought-tools">
        {item.note && (
          <button aria-label="Remove note" onClick={() => void finish(true)}>
            <Trash2 size={16} />
          </button>
        )}
        <span role="status">{status}</span>
        <button onClick={() => void finish()}>
          <Check size={15} /> Done
        </button>
      </div>
    </div>
  );
}

export function ArticleNotes({
  url,
  notes,
  marks,
  jump,
}: {
  url: string;
  notes: Annotation[];
  marks: Marks;
  jump?: string;
}) {
  const [editing, edit] = useState<Annotation>();
  const [writingId, setWritingId] = useState<string>();
  function begin(note: Annotation) {
    setWritingId(note.id);
    edit(note);
  }
  const [review, toggle] = useState(false);
  const target = useRef<HTMLButtonElement>(null);
  const shown = notes.some((note) => note.id === jump);
  useLayoutEffect(() => {
    if (!shown) return;
    target.current?.scrollIntoView({ block: "center", behavior: "instant" });
    target.current?.focus({ preventScroll: true });
  }, [jump, shown]);
  const passages = marks.annotations;
  return (
    <section className="article-thoughts" aria-label="Article notes">
      <div className="thought-heading">
        <button
          className="thought-start"
          disabled={!!editing}
          onClick={() => begin(blank(url))}
        >
          <PenLine size={16} />
          {editing
            ? "Your thoughts"
            : notes.length
              ? "Add a thought"
              : "What stayed with you?"}
        </button>
        {!!passages.length && (
          <button
            className="thought-review"
            aria-expanded={review}
            onClick={() => toggle(!review)}
          >
            <Highlighter size={15} />
            {passages.length}{" "}
            {passages.length === 1 ? "highlight" : "highlights"}
            <ChevronDown size={14} />
          </button>
        )}
      </div>
      {review && (
        <div className="thought-passages">
          {[...passages]
            .sort((a, b) => a.quote!.start - b.quote!.start)
            .map((mark) => (
              <div key={mark.id} data-colour={mark.colour}>
                {mark.quote!.exact}
                {mark.note && <small>{mark.note}</small>}
              </div>
            ))}
        </div>
      )}
      {editing && (
        <Editor
          key={editing.id}
          item={editing}
          save={marks.save}
          fork={setWritingId}
          close={() => edit(undefined)}
        />
      )}
      {notes.map((note) =>
        editing && note.id === writingId ? null : (
          <button
            key={note.id}
            className="thought-entry"
            ref={note.id === jump ? target : undefined}
            onClick={() => begin(note)}
          >
            {note.note}
          </button>
        ),
      )}
    </section>
  );
}
