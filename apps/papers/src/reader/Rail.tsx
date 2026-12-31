import { linksTo } from "../notes/render";
import {
  Fragment,
  type ReactNode,
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FolderInput,
  ListFilter,
  MessageSquarePlus,
  Link2,
  Maximize2,
  TextQuote,
  Pencil,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { AreaPreview } from "../AreaPreview";
import { sidebarKeys } from "../sidebars";
import { usePapers, folderPath, routeTo, type Marginalia } from "../context";
import {
  missingKind,
  recoveryLabels,
  articleSource,
  version,
  byline,
  dateLabel,
  ink,
  newRow,
  palette,
  sizeLabel,
  type Edition,
  type FileRef,
  type Mark,
  type Note,
  type Paper,
} from "../model";
import { attribution, contentOf, entryLabel, excerpt } from "../Marginalia";
import { NoteBody, NotePage } from "../notes/NoteBody";
import { Drafts, type Draft } from "../notes/drafts";
import { Desk } from "../views";
import { Menu, IconButton, Modal, download, external } from "../ui";
import { single } from "../ingest";
import { readProjection } from "../projection";
import { reference } from "../files";
import { Compose, Magnifier, SidebarRight, More } from "@workbench/workspace-icons";
import type { Bubble, Panel } from "./types";

function useRemoveMark() {
  const { run, library } = usePapers();
  return (mark: Mark) => {
    const removal = library.removeMark(mark);
    return run(removal, {
      text: mark.kind === "highlight" ? "Highlight removed" : "Annotation removed",
      undo: async () => {
        const restore = await removal;
        await restore();
      },
    });
  };
}

export function SelectionMenu({
  bubble,
  protectMark,
  paperId,
  editionId,
  close,
  focus,
  quoteNote,
}: {
  bubble: Bubble;
  protectMark: (id?: string) => void;
  paperId: string;
  editionId: string;
  close: () => void;
  focus: (id: string) => void;
  quoteNote: (mark: Mark) => void;
}) {
  const { library, run } = usePapers();
  const { quote, mark, anchors, article, x, y } = bubble;
  const [writing, write] = useState(bubble.kind === "note" && !mark);
  const [comment, set] = useState(mark?.comment ?? "");
  const dirty = comment !== (mark?.comment ?? "");
  const [saving, save] = useState(false);
  // The same mark can be open on the page and in the sidebar.
  // Do not let a second editor or removal invalidate this draft.
  const editing = writing || dirty || saving;
  useLayoutEffect(() => {
    if (!editing || !mark) return;
    protectMark(mark.id);
    return () => protectMark();
  }, [editing, mark, protectMark]);
  const ref = useRef<HTMLDivElement>(null);
  const removeMark = useRemoveMark();
  useLayoutEffect(() => {
    const root = ref.current!;
    const width = root.offsetWidth,
      height = root.offsetHeight;
    root.style.left = Math.max(9, Math.min(innerWidth - width - 9, x - width / 2)) + "px";
    root.style.top =
      Math.max(9, Math.min(innerHeight - height - 9, y - height > 15 ? y - height - 11 : y + 28)) +
      "px";
    function dismiss(e: Event) {
      if (!editing && !root.contains(e.target as Node)) close();
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [x, y, close, writing, editing]);
  async function commit(color: string, cite = false) {
    if (saving) return;
    save(true);
    const row: Mark = {
      ...newRow(),
      paperId,
      editionId,
      kind: bubble.kind ?? "highlight",
      quote,
      anchors,
      article,
      comment,
      color,
      tags: [],
    };
    const ok = await run(
      mark ? library.saveMark(mark, comment, color) : library.put("marks", row),
      dirty ? "Comment saved" : undefined,
    );
    save(false);
    if (ok) {
      focus(mark?.id ?? row.id);
      if (cite) quoteNote(mark ? { ...mark, comment, color } : row);
      close();
    }
  }
  const label = ["Yellow", "Green", "Blue", "Pink", "Purple", "Orange"];
  return (
    <div
      className="selection-menu"
      ref={ref}
      role="group"
      aria-label="Annotate selection"
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
      }}
    >
      <div className="selection-tools">
        {palette.map((color, i) => (
          <button
            className="dot"
            type="button"
            key={color}
            title={label[i] + " highlight"}
            aria-label={label[i] + " highlight"}
            onClick={() => void commit(color)}
            disabled={saving}
          >
            <i style={{ background: color }}>{mark && ink(mark.color) === color && <Check />}</i>
          </button>
        ))}
        <span className="divider" />
        <IconButton label="Comment" onClick={() => write(!writing)} aria-pressed={writing}>
          <MessageSquarePlus />
        </IconButton>
        {(quote || (mark?.kind ?? bubble.kind) === "area") && (
          <IconButton
            label={quote ? "Quote in note" : "Insert area in note"}
            title={
              quote
                ? mark
                  ? "Quote in note"
                  : "Highlight and quote in note"
                : "Insert area in note"
            }
            disabled={saving}
            onClick={() => void commit(mark?.color ?? palette[0], true)}
          >
            <TextQuote />
          </IconButton>
        )}
        {quote && (
          <IconButton
            label="Copy passage"
            onClick={async () => {
              if ((await run(navigator.clipboard.writeText(quote), "Copied")) && !dirty && !writing)
                close();
            }}
          >
            <Copy />
          </IconButton>
        )}
        {mark && (
          <IconButton
            label="Remove annotation"
            disabled={saving || dirty}
            title={dirty ? "Save your comment before removing" : "Remove annotation"}
            onClick={async () => {
              save(true);
              if (await removeMark(mark)) close();
              else save(false);
            }}
          >
            <Trash2 />
          </IconButton>
        )}
        <IconButton label="Dismiss selection" onClick={close}>
          <X />
        </IconButton>
      </div>
      {mark?.comment && !writing && (
        <button className="existing-comment" onClick={() => write(true)}>
          {mark.comment}
        </button>
      )}
      {writing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void commit(mark?.color ?? palette[0]);
          }}
        >
          <textarea
            className="field"
            autoFocus
            placeholder="Add a thought…"
            aria-label="Comment"
            readOnly={saving}
            value={comment}
            onChange={(e) => set(e.target.value)}
            maxLength={12000}
            rows={3}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter")
                void commit(mark?.color ?? palette[0]);
            }}
          />
          <div className="actions">
            <button className="primary" disabled={saving}>
              Save
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
function Confirm({ item, close }: { item: Note; close: () => void }) {
  const { library, run } = usePapers();
  return (
    <Modal title="Remove this entry?" close={close}>
      <p>{excerpt(item).slice(0, 180)}</p>
      <div className="actions">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary danger"
          onClick={async () => {
            if (await run(library.remove("notes", item.id), "Entry removed")) {
              close();
            }
          }}
        >
          Remove
        </button>
      </div>
    </Modal>
  );
}
function Comment({ item, close }: { item: Mark; close: () => void }) {
  const { library, run } = usePapers();
  const [text, change] = useState(item.comment);
  const [busy, set] = useState(false);
  async function submit() {
    if (busy) return;
    set(true);
    if (await run(library.saveMark(item, text), "Comment saved")) close();
    set(false);
  }
  return (
    <Modal title="Edit comment" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {item.quote && <p className="clipped">{item.quote}</p>}
        <textarea
          data-focus
          rows={7}
          aria-label="Comment"
          value={text}
          maxLength={12000}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="actions">
          <button className="secondary" type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            Save comment
          </button>
        </div>
      </form>
    </Modal>
  );
}

type SwitchPanel = (panel: Panel) => void;

export function RailHeader({
  panel,
  switchPanel,
  children,
}: {
  panel: Exclude<Panel, null>;
  switchPanel: SwitchPanel;
  children?: ReactNode;
}) {
  return (
    <div className="rail-top notes-head">
      <button aria-pressed={panel === "notes"} onClick={() => switchPanel("notes")}>
        Notes
      </button>
      <button aria-pressed={panel === "details"} onClick={() => switchPanel("details")}>
        Details
      </button>
      <div className="rail-buttons">
        {children}
        <IconButton
          label="Close panel"
          shortcut={sidebarKeys.secondary}
          onClick={() => switchPanel(null)}
        >
          <SidebarRight className="rail-hide" />
          <X className="sheet-hide" />
        </IconButton>
      </div>
    </div>
  );
}

const leaf = (item: Marginalia) =>
  "quote" in item ? item.pageLabel?.trim() || item.anchors[0]?.page?.toString() : undefined;

function groupLabel(item: Marginalia, byDate: boolean) {
  if (byDate) return dateLabel(item.createdAt);
  const page = leaf(item);
  return page ? "Page " + page : "";
}

function NotesFilter({
  value,
  find,
  dismiss,
}: {
  value: string;
  find: (value: string) => void;
  dismiss: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="rail-top note-filter" role="search">
      <Magnifier aria-hidden />
      <input
        aria-label="Search notes"
        placeholder="Search notes"
        ref={input}
        type="search"
        autoFocus
        autoComplete="off"
        value={value}
        onChange={(e) => find(e.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          if (value) find("");
          else dismiss();
        }}
      />
      {value && (
        <IconButton
          label="Clear search notes"
          onClick={() => {
            find("");
            input.current?.focus();
          }}
        >
          <X />
        </IconButton>
      )}
      <button className="filter-done" onClick={dismiss}>
        Done
      </button>
    </div>
  );
}

export function Notes({
  switchPanel,
  paper,
  marks,
  editingMark,
  notes,
  visit,
  focused,
  write,
  standalone,
}: {
  paper: Paper;
  marks: Mark[];
  editingMark?: string;
  notes: Note[];
  visit: (entry: Marginalia) => void;
  focused: string | null;
  write: (note?: Note, draft?: Draft) => void;
  standalone: boolean;
  switchPanel: SwitchPanel;
}) {
  const { library, run } = usePapers();
  const [edit, set] = useState<Mark>();
  const [reading, read] = useState<string>();
  const open = notes.find((n) => n.id === reading);
  const [remove, ask] = useState<Note>();
  const removeMark = useRemoveMark();
  const [searching, setSearching] = useState(false);
  const [filter, find] = useState("");
  const [order, orderBy] = useState("page");
  const active = useRef<HTMLDivElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [focused, filter, order]);
  const entries = [...notes, ...marks].filter(
    (e) => !filter || contentOf(e).toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
  );
  const offset = (item: Marginalia) =>
    "body" in item ? -1 : (item.anchors[0]?.page ?? item.article?.start ?? Number.MAX_SAFE_INTEGER);
  entries.sort(
    (a, b) => (order === "page" ? offset(a) - offset(b) : 0) || b.createdAt - a.createdAt,
  );
  return (
    <>
      {searching ? (
        <NotesFilter
          value={filter}
          find={find}
          dismiss={() => {
            find("");
            setSearching(false);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLButtonElement>(".notes-head .menu > button")
                ?.focus({ preventScroll: true }),
            );
          }}
        />
      ) : (
        <RailHeader panel="notes" switchPanel={switchPanel}>
          {notes.length + marks.length > 0 && (
            <Menu label="Note options" trigger={<ListFilter />}>
              <button onClick={() => setSearching(true)}>
                <Magnifier />
                Search notes
              </button>
              <hr />
              <button onClick={() => orderBy("page")}>
                Page order {order === "page" && <Check className="end" />}
              </button>
              <button onClick={() => orderBy("date")}>
                Newest first {order === "date" && <Check className="end" />}
              </button>
            </Menu>
          )}
          <IconButton
            label="New note"
            title="New note (⇧N)"
            onPointerEnter={Desk.warm}
            onFocus={Desk.warm}
            onClick={() => write()}
          >
            <Compose />
          </IconButton>
        </RailHeader>
      )}
      <div className="rail-scroll rail-notes">
        <Drafts paperId={paper.id} write={write} notes={notes} />
        {!entries.length && (
          <div className="rail-empty">
            {filter ? (
              <p>No matching notes</p>
            ) : (
              <>
                <button onClick={() => write()} onPointerEnter={Desk.warm} onFocus={Desk.warm}>
                  Write a note
                </button>
                <p>Highlights and comments will appear here.</p>
              </>
            )}
          </div>
        )}
        {entries.map((item, index) => {
          const isMark = "quote" in item;
          const chosen = focused === item.id;
          const editing = isMark && editingMark === item.id;
          const day = order === "date";
          const group = groupLabel(item, day);
          const boundary = group && (!index || groupLabel(entries[index - 1], day) !== group);
          const origin = attribution(item);
          const body = !isMark && chosen && !standalone;
          return (
            <Fragment key={(isMark ? "m" : "n") + item.id}>
              {boundary && <h3 className="note-group">{group}</h3>}
              <div
                ref={chosen ? active : null}
                className={
                  "rail-entry " +
                  (isMark ? "annotation" : "writing-entry") +
                  (chosen ? " focused" : "")
                }
                style={isMark ? ({ "--mark-color": ink(item.color) } as CSSProperties) : undefined}
              >
                <button
                  className="jump"
                  disabled={editing}
                  onClick={() => visit(item)}
                  title={entryLabel(item) + " · " + origin}
                >
                  {isMark ? (
                    <>
                      <span className="entry-kind">{entryLabel(item)}</span>
                      <span className="source-quote">
                        {item.kind === "area" ? (
                          <AreaPreview item={item} />
                        ) : (
                          <span className={chosen ? "full-entry" : "clipped"}>{excerpt(item)}</span>
                        )}
                      </span>
                      {(item.quote || item.kind === "area") && item.comment && (
                        <span className="note-comment">{item.comment}</span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="entry-kind">Note</span>
                      {!body && (
                        <span className="clipped note-summary">{excerpt(item, "collapsed")}</span>
                      )}
                      {body && <span className="entry-time">{origin}</span>}
                    </>
                  )}
                </button>
                {body && <NoteBody note={item} paperId={paper.id} />}
                {((!isMark && !body) || (isMark && chosen)) && (
                  <span className="entry-time" title={new Date(item.createdAt).toLocaleString()}>
                    {origin}
                  </span>
                )}
                <div className="entry-actions">
                  <Menu label="Entry actions" trigger={<More />} inScroller>
                    <small
                      className="entry-source"
                      title={new Date(item.createdAt).toLocaleString()}
                    >
                      {entryLabel(item)} · {origin}
                    </small>
                    <button
                      disabled={editing}
                      onPointerEnter={() => {
                        if (!isMark) void Desk.warm();
                      }}
                      onClick={() => (isMark ? set(item) : write(item))}
                    >
                      <Pencil />
                      {isMark ? "Edit comment" : "Edit note"}
                    </button>
                    {!isMark && !standalone && (
                      <button onClick={() => read(item.id)}>
                        <Maximize2 />
                        Open full note
                      </button>
                    )}
                    <button
                      onClick={() =>
                        void run(
                          navigator.clipboard.writeText(
                            new URL(routeTo(paper.id, item), location.href).href,
                          ),
                          "Link copied",
                        )
                      }
                    >
                      <Link2 />
                      Copy link to entry
                    </button>
                    {!isMark && item.original && (
                      <button
                        onClick={() =>
                          void run(
                            library
                              .file(item.original!)
                              .then((blob) => download(blob, item.original!.name)),
                          )
                        }
                      >
                        <FileDown />
                        Download original note
                      </button>
                    )}
                    <hr />
                    <button
                      className="remove-entry"
                      disabled={editing}
                      onClick={() => (isMark ? void removeMark(item) : ask(item))}
                    >
                      <Trash2 />
                      Remove entry
                    </button>
                  </Menu>
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>
      {edit && <Comment item={edit} close={() => set(undefined)} />}
      {open && (
        <Modal title="Note" className="note-window" close={() => read(undefined)}>
          <NotePage
            note={open}
            edit={() => {
              read(undefined);
              write(open);
            }}
            scale={1}
          />
        </Modal>
      )}
      {remove && <Confirm item={remove} close={() => ask(undefined)} />}
    </>
  );
}
function Backlinks({ paper }: { paper: Paper }) {
  const { data } = usePapers();
  const { notes, papers } = data;
  const entries = useMemo(() => {
    const path = routeTo(paper.id);
    return notes
      .filter(
        (n) =>
          n.paperId !== paper.id && n.markdown && n.body.includes(path) && linksTo(n.body, path),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [notes, paper.id]);
  if (!entries.length) return null;
  return (
    <section className="backlinks">
      <h3>Linked from</h3>
      {entries.map((entry) => {
        const owner = papers.find((p) => p.id === entry.paperId);
        if (!owner) return null;
        return (
          <a key={entry.id} className="backlink" href={routeTo(owner.id, entry)}>
            <span>{owner.title}</span>
            <small>{attribution(entry)}</small>
          </a>
        );
      })}
    </section>
  );
}
export function Details({
  paper: p,
  editions,
  active,
  choose,
}: {
  paper: Paper;
  editions: Edition[];
  active?: Edition;
  choose: (id: string) => void;
}) {
  const { library, data, show, run } = usePapers();
  const folders = data.folders.filter((f) =>
    data.links.some((l) => l.paperId === p.id && l.folderId === f.id),
  );
  const recoveryURL = external(active?.recovery?.url);
  const url = external(p.url) ?? (p.doi ? external("https://doi.org/" + p.doi) : undefined);
  const input = useRef<HTMLInputElement>(null);
  async function attach(file: File) {
    if (!active) return;
    if (!/\.(md|markdown)$/i.test(file.name)) throw Error("Choose a Markdown file.");
    const ref = await reference(file, file.name);
    await library.attach(active.id, ref, file);
  }
  const replacement = useRef<HTMLInputElement>(null);
  async function recover(file: File) {
    if (!active?.missing) return;
    const { data } = await single(file);
    await library.recover(active.id, data.editions[0], file);
  }
  const selected = active && version(active);
  async function review() {
    if (!selected) return;
    const header = readProjection(await (await library.file(selected.file)).text());
    const meta = header?.metadata;
    if (!meta) throw Error("This version has no metadata suggestions.");
    if (active?.pdf?.id !== header.source) throw Error("This version belongs to a different PDF.");
    show({
      type: "paper",
      suggestions: true,
      paper: {
        ...p,
        title: meta.title.trim() || p.title,
        coverTitle: meta.shortTitle.trim() || p.coverTitle,
        authors: meta.authors.length ? meta.authors : p.authors,
        doi: meta.doi.trim() || p.doi,
        year: meta.year.trim() || p.year,
        venue: meta.venue.trim() || p.venue,
      },
    });
  }
  return (
    <div className="rail-scroll details">
      <h2>{p.title}</h2>
      <p>
        {byline(p)}
        {p.venue && (
          <>
            <br />
            {p.venue}
          </>
        )}
      </p>
      <div className="button-row">
        <button className="secondary" onClick={() => show({ type: "paper", paper: p })}>
          <Pencil />
          Edit details
        </button>
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="secondary">
            Source
            <ExternalLink />
          </a>
        )}
      </div>
      {p.abstract && (
        <section>
          <h3>Abstract</h3>
          <p>{p.abstract}</p>
        </section>
      )}
      {p.tags.length > 0 && (
        <section>
          <h3>Tags</h3>
          <p>{p.tags.join(" · ")}</p>
        </section>
      )}
      <section>
        <h3>
          Folders
          <IconButton label="Organize folders" onClick={() => show({ type: "members", paper: p })}>
            <FolderInput />
          </IconButton>
        </h3>
        {folders.map((f) => (
          <a className="folder-link" key={f.id} href={folderPath(f.id)}>
            {f.name}
          </a>
        ))}
        {!folders.length && <p>Unfiled</p>}
      </section>
      <Backlinks paper={p} />
      <section>
        <h3>Files</h3>
        {editions.length > 1 && (
          <select
            className="field"
            aria-label="Attachment"
            value={active?.id}
            onChange={(e) => choose(e.target.value)}
          >
            {editions.map((e, i) => (
              <option key={e.id} value={e.id}>
                {i + 1}. {e.title}
              </option>
            ))}
          </select>
        )}
        {active?.recovered && (
          <div className="source-evidence">
            <strong>
              {active.recovery ? recoveryLabels[active.recovery.match] : "Recovered copy"}
            </strong>
            <p>
              {active.recovery?.note ??
                (active.projection === "Recovered web page"
                  ? "This page may differ from the original saved version."
                  : "Some original highlights may be offset.")}
            </p>
            <p>
              Recovered copy · {active.recovered}
              {active.missingName && (
                <>
                  <br />
                  Expected · {active.missingName}
                </>
              )}
            </p>
            {recoveryURL && (
              <a href={recoveryURL} target="_blank" rel="noreferrer">
                Recovery source <ExternalLink size={13} />
              </a>
            )}
          </div>
        )}
        {active?.missing && (
          <>
            <p>Missing at import · {active.missing}</p>
            {missingKind(active) !== "other" && (
              <button className="secondary" onClick={() => replacement.current?.click()}>
                <Upload /> Add replacement
              </button>
            )}
            <input
              type="file"
              hidden
              ref={replacement}
              accept={missingKind(active) === "pdf" ? ".pdf" : ".html,.htm"}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (
                  file &&
                  window.confirm(
                    "Use " +
                      file.name +
                      " as a replacement for " +
                      active.missing +
                      "? Check that the edition matches. Original annotations will be kept.",
                  )
                )
                  void run(recover(file), "Replacement attached");
                e.target.value = "";
              }}
            />
          </>
        )}
        {active?.versions?.length ? (
          <>
            <label>
              Article version
              <select
                className="field"
                value={selected?.file.id ?? ""}
                onChange={(e) =>
                  void run(
                    library.patch("editions", active.id, {
                      selectedVersion: e.target.value || undefined,
                    }),
                  )
                }
              >
                {(active.pdf || active.html || active.markdown || active.text) && (
                  <option value="">
                    {active.projection === "Recovered web page" ? "" : "Original · "}
                    {articleSource({ ...active, selectedVersion: undefined })}
                  </option>
                )}
                {active.versions.map((v, i) => (
                  <option key={v.file.id} value={v.file.id}>
                    {i + 1}. {v.engine} · {v.file.name}
                  </option>
                ))}
              </select>
            </label>
            {selected?.engine === "Helium" && selected.suggestions !== false && (
              <button className="quiet" onClick={() => void run(review())}>
                <Pencil /> Review metadata
              </button>
            )}
          </>
        ) : (
          active?.projection && <p>Article source · {articleSource(active)}</p>
        )}
        {Array.from(
          new Map(
            [
              active?.pdf,
              ...(active?.supplements ?? []),
              active?.reader?.file,
              ...(active?.versions ?? []).map((v) => v.file),
              active?.markdown,
              active?.html,
              active?.text,
              active?.attachment,
              p.metadata,
              active?.metadata,
            ]
              .filter((f): f is FileRef => !!f)
              .map((f) => [f.id, f]),
          ).values(),
        ).map((f) => (
          <button
            key={f.id}
            className="file-save"
            title={f.name}
            onClick={() => void run(library.file(f).then((blob) => download(blob, f.name)))}
          >
            <Download />
            <span>{f.name}</span>
            <small>{sizeLabel(f.size)}</small>
          </button>
        ))}
        {active && (
          <button className="quiet" onClick={() => input.current?.click()}>
            <Upload />
            Attach Markdown
          </button>
        )}
        <input
          hidden
          type="file"
          ref={input}
          accept=".md,.markdown"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void run(attach(file), "Article attached");
            e.target.value = "";
          }}
        />
      </section>
      <section>
        <h3>History</h3>
        <p>
          Added {dateLabel(p.createdAt)}
          <br />
          Modified {dateLabel(p.updatedAt)}
          {p.origin && (
            <>
              <br />
              {p.origin.app} · {p.origin.key}
            </>
          )}
        </p>
      </section>
    </div>
  );
}
