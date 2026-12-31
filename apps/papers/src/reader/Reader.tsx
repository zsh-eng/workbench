import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Command,
  Download,
  FileText,
  FolderInput,
  Highlighter,
  Info,
  Scan,
  Minus,
  Plus,
  Star,
  X,
} from "lucide-react";
import { Back, SidebarLeft, SidebarRight, Magnifier, More } from "@workbench/workspace-icons";
import { usePapers, primary, route, type Marginalia } from "../context";
import {
  mergeBookmarks,
  resumePosition,
  positionFor,
  type Edition,
  articleRef,
  articleSource,
  version,
  type Mark,
  type Paper,
  type Note,
  type Position,
} from "../model";
import { PDFOptions } from "../PDFOptions";
import { sidebarKeys, useSidebars } from "../sidebars";
import { commandKey, IconButton, Menu, useExit } from "../ui";
import { Notes, Details, SelectionMenu, RailHeader } from "./Rail";
import { FloatingTools } from "./FloatingTools";
import { steppedZoom, type ZoomControls } from "./pageZoom";
import type { Bubble, Jump, Panel, Surface } from "./types";
import "./reader.css";

import { Article, PDF, Desk, whenIdle } from "../views";
import { NotePage, Picture } from "../notes/NoteBody";
import type { Target, Draft } from "../notes/drafts";
import "../notes/notes.css";
interface Props {
  paper: Paper;
  back: string;
  view: ReturnType<typeof route>;
}
function initialView(paper: Paper, edition?: Edition, saved?: Position): Position {
  const pos = resumePosition(paper.id, edition, saved);
  if (!edition?.pdf) pos.mode = "article";
  else if (
    !positionFor(saved, edition.id) &&
    !edition.reader &&
    innerWidth <= 720 &&
    (articleRef(edition) || edition.embeddedText)
  )
    pos.mode = "article";
  return pos;
}
export default function Reader({ paper, back, view }: Props) {
  const { data, library, flash, run, show, session } = usePapers();
  const editions = useMemo(
    () => data.editions.filter((e) => e.paperId === paper.id),
    [data.editions, paper.id],
  );
  const marks = useMemo(
    () => data.marks.filter((m) => m.paperId === paper.id),
    [data.marks, paper.id],
  );
  const notes = useMemo(
    () => data.notes.filter((m) => m.paperId === paper.id),
    [data.notes, paper.id],
  );
  const linked = marks.find((m) => m.id === view.mark);
  const saved = data.positions.find((p) => p.id === paper.id);
  const [chosen, choose] = useState(linked?.editionId ?? view.edition ?? saved?.editionId);
  const edition = editions.find((e) => e.id === chosen) ?? primary(editions);
  const readable = !!(edition?.pdf || (edition && articleRef(edition)));
  const [panel, setPanel] = useState<Panel>(
    view.edition && !view.find
      ? "details"
      : (view.note && readable) || (view.mark && innerWidth > 850)
        ? "notes"
        : null,
  );
  const lastPanel = useRef<NonNullable<Panel>>("notes");
  const [desk, setDesk] = useState<Target>();
  const [deskHidden, hideDesk] = useState(false);
  const writing = !!desk && !deskHidden;
  const revealDesk = useCallback(() => hideDesk(false), []);
  const [wide, expand] = useState(false);
  const [insertion, insert] = useState<{ mark: Mark; append: boolean }>();
  function write(note?: Note, draft?: Draft) {
    revealDesk();
    if (desk) return;
    setPanel(null);
    setDesk({
      id: note?.id ?? (draft?.creating ? draft.noteId : crypto.randomUUID()),
      creating: !note,
      draft,
    });
    expand(!readable);
  }
  useEffect(() => {
    if (panel === "notes") return whenIdle(() => void Desk.warm());
  }, [panel]);
  const shownPanel = useExit(panel, "(max-width: 850px)");
  const [focused, focus] = useState<string | null>(view.mark || view.note);
  const [jump, setJump] = useState<Jump | undefined>(linked ? { mark: linked } : undefined);
  const [bubble, setBubble] = useState<Bubble | null>(null);
  const [editingMark, protectMark] = useState<string>();
  const [query, search] = useState<string | null>(view.find);
  const [hit, setHit] = useState(0);
  const [total, hits] = useState<number | null>(null);
  const [contents, setContents] = useState(false);
  const [navOpen, openNav] = useState(false);
  const [area, setArea] = useState(false);
  const [navHost, attach] = useState<HTMLElement | null>(null);
  const closeNav = useCallback(() => openNav(false), []);
  const picked = useCallback(() => {
    if (innerWidth <= 850) openNav(false);
  }, []);
  // The desktop rails can coexist. When they become sheets at compact
  // widths, keep an active Find visible and never stack both drawers.
  const finding = query !== null;
  useEffect(() => {
    const compact = matchMedia("(max-width: 850px)");
    const fit = () => {
      if (!compact.matches) return;
      // The rail owns the comment dialog and its unsaved draft.
      if (finding && !document.querySelector(".rail dialog[open]")) setPanel(null);
      if (panel || finding || writing) openNav(false);
    };
    fit();
    compact.addEventListener("change", fit);
    return () => compact.removeEventListener("change", fit);
  }, [panel, finding, writing]);
  const closeContents = useCallback(() => setContents(false), [setContents]);
  const [zoom, magnify] = useState(1);
  const zoomer = useRef<ZoomControls>(null);
  const [size, resize] = useState(() => Number(localStorage.getItem("papers:articleScale") || 1));
  const [initial] = useState(() => initialView(paper, edition, saved));
  useEffect(() => {
    void run(library.visit(paper.id));
  }, [library, run, paper.id]);
  const [mode, switchTo] = useState<Position["mode"]>(
    linked?.anchors.length && edition?.pdf
      ? "pdf"
      : linked?.article || view.find
        ? "article"
        : initial.mode,
  );
  const [pages, pageCount] = useState(edition?.pageCount ?? 0);
  const [page, setPage] = useState(initial.page);
  const [pageInput, type] = useState<string | null>(null);
  const [resume, setResume] = useState<Position>(() => ({ ...initial, mode }));
  const position = useRef<Position>(resume);
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    void run(library.savePosition(position.current));
  }, [library, run]);
  const progress = useCallback(
    (changes: Partial<Position>) => {
      const pos = position.current;
      if (
        (changes.editionId ?? pos.editionId) === pos.editionId &&
        (changes.mode ?? pos.mode) === pos.mode &&
        (changes.page ?? pos.page) === pos.page &&
        (!("articlePage" in changes) || changes.articlePage === pos.articlePage) &&
        Math.abs((changes.offset ?? pos.offset) - pos.offset) < 0.0001 &&
        Math.abs((changes.articleOffset ?? pos.articleOffset) - pos.articleOffset) < 0.00001
      )
        return;
      position.current = { ...pos, ...changes, updatedAt: Date.now() };
      if (changes.offset !== undefined) position.current.pdfTop = changes.pdfTop;
      if (changes.page !== undefined && changes.page !== pos.page) setPage(changes.page);
      dirty.current = true;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 450);
    },
    [flush],
  );
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flush]);
  function close() {
    bubble?.clear();
    setBubble(null);
  }
  function resetFind() {
    search(null);
    setHit(0);
    hits(0);
  }
  function changeMode(next: Position["mode"]) {
    if (next === mode) return;
    setArea(false);
    close();
    resetFind();
    setResume({ ...position.current, mode: next });
    switchTo(next);
    progress({ mode: next });
    // Switching modes is discrete. A quick offline reload must not reopen
    // the previous view while waiting for the scroll debounce.
    flush();
    const target = marks.find((m) => m.id === focused && m.editionId === edition?.id);
    const visible =
      target &&
      Array.from(
        document.querySelectorAll('.viewport [data-mark="' + CSS.escape(target.id) + '"]'),
      ).some((el) => {
        const box = (el.querySelector(":scope > div") ?? el).getBoundingClientRect();
        return box.height > 0 && box.bottom > 50 && box.top < innerHeight;
      });
    // A deliberate selection takes precedence while it is still on screen.
    // Otherwise cross the page boundary only when the reader has moved.
    const { page, articlePage } = position.current;
    const destination = next === "pdf" ? articlePage : page;
    if (!visible) focus(null);
    setJump(
      visible
        ? { mark: target }
        : destination && page !== articlePage
          ? { page: destination }
          : undefined,
    );
  }
  function changeEdition(id: string, mark?: Mark) {
    const next = editions.find((e) => e.id === id);
    if (!next) return;
    const pos = initialView(paper, next, mergeBookmarks(position.current, saved));
    if (mark?.anchors.length && next.pdf) pos.mode = "pdf";
    else if (mark?.article) pos.mode = "article";
    setArea(false);
    choose(next.id);
    close();
    resetFind();
    pageCount(next.pageCount ?? 0);
    setResume(pos);
    switchTo(pos.mode);
    progress({ ...pos, articlePage: pos.articlePage, pdfTop: pos.pdfTop });
    setJump(mark ? { mark } : undefined);
    focus(mark?.id ?? null);
  }
  function visit(item: Marginalia) {
    focus(item.id);
    close();
    if (!("quote" in item)) {
      if (!readable && innerWidth <= 850) setPanel(null);
      return;
    }
    if (item.editionId !== edition?.id) changeEdition(item.editionId, item);
    else {
      if (item.anchors.length && edition.pdf) changeMode("pdf");
      else if (item.article) changeMode("article");
      setJump({ mark: item });
    }
    if (innerWidth <= 850) setPanel(null);
  }
  const pdf = mode === "pdf" && !!edition?.pdf;
  const documentFile = edition && (pdf ? edition.pdf : (articleRef(edition) ?? edition.pdf));
  const pageNote = !documentFile
    ? (notes.find((n) => n.id === focused) ?? notes.find((n) => n.id === paper.id) ?? notes[0])
    : undefined;
  const picture =
    edition?.attachment && /^image\/(?:png|jpeg|gif|webp)$/.test(edition.attachment.type)
      ? edition.attachment
      : undefined;
  const waiting =
    documentFile &&
    (!data.available.has(documentFile.id) ||
      (!pdf &&
        edition &&
        !version(edition) &&
        edition.images?.some((f) => !data.available.has(f.id))));
  const annotations = useMemo(
    () => marks.filter((m) => m.editionId === edition?.id),
    [marks, edition?.id],
  );
  function gotoSection() {
    picked();
    close();
    resetFind();
    if (innerWidth <= 850) setPanel(null);
    setContents(true);
  }
  const scale = pdf ? zoom : size;
  function zoomBy(step: -1 | 0 | 1) {
    if (pdf) {
      if (zoomer.current) zoomer.current.adjust(step);
      else magnify((value) => steppedZoom(value, step));
      return;
    }
    const next = step
      ? Math.round(Math.max(0.8, Math.min(size + step * 0.1, 1.65)) * 100) / 100
      : 1;
    resize(next);
    localStorage.setItem("papers:articleScale", String(next));
  }
  const available = !!documentFile && !waiting;
  const navigatorVisible = navOpen && available && !(writing && wide);
  function toggleNavigator() {
    if (innerWidth <= 850) {
      setPanel(null);
      resetFind();
      if (writing) hideDesk(true);
    } else if (writing && wide) expand(false);
    openNav(!navigatorVisible);
  }
  function toggleSecondary(notes = false) {
    if (innerWidth <= 850) {
      closeNav();
      resetFind();
    }
    if (desk) {
      hideDesk(!deskHidden);
      return;
    }
    if (panel) lastPanel.current = panel;
    setPanel(notes && panel !== "notes" ? "notes" : panel ? null : lastPanel.current);
  }
  // Keep the local comment draft and selection anchor in place. Native
  // dialogs (including rail comments) are guarded by the key dispatcher.
  useSidebars(
    "reader",
    available && !bubble ? toggleNavigator : undefined,
    !bubble ? toggleSecondary : undefined,
  );
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        !location.hash.startsWith("#/paper/") ||
        document.querySelector("dialog[open]") ||
        e.isComposing ||
        e.defaultPrevented
      )
        return;
      if (e.target instanceof HTMLElement && e.target.closest(".writing-desk")) return;
      if (
        e.key.toLowerCase() === "n" &&
        e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !desk &&
        !bubble &&
        !(
          e.target instanceof HTMLElement &&
          (e.target.matches("input,textarea,select") || e.target.isContentEditable)
        )
      ) {
        e.preventDefault();
        write();
        return;
      }
      if (e.key === "k" && (e.metaKey || e.ctrlKey) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        show({ type: "switch" });
        return;
      }
      if (
        !(
          e.target instanceof HTMLElement &&
          (e.target.matches("input, textarea, select") || e.target.isContentEditable)
        ) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.repeat &&
        !bubble
      ) {
        if (e.key === "o" && documentFile && !waiting) {
          e.preventDefault();
          gotoSection();
        }
        if (e.key === "n" && !writing) {
          e.preventDefault();
          toggleSecondary(true);
        }
        if (e.key === "g" && pdf) {
          e.preventDefault();
          document.querySelector<HTMLInputElement>(".pages input")?.focus();
        }
      }
      if (
        documentFile &&
        !e.altKey &&
        (e.metaKey || e.ctrlKey) &&
        ["+", "=", "-", "0"].includes(e.key)
      ) {
        e.preventDefault();
        zoomBy(e.key === "0" ? 0 : e.key === "-" ? -1 : 1);
        return;
      }
      if (documentFile && e.key === "f" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        search((q) => q ?? "");
        requestAnimationFrame(() =>
          document.querySelector<HTMLInputElement>(".reader-find input")?.select(),
        );
      }
      if (e.key === "Escape") {
        if (bubble) close();
        else if (query !== null) resetFind();
        else if (area) setArea(false);
        else if (panel) setPanel(null);
        else if (navOpen) closeNav();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });

  const surface: Omit<Surface, "edition"> = {
    contents,
    nav: { host: navHost, page, close: closeNav, picked, find: gotoSection },
    closeContents,
    paper,
    library,
    marks: annotations,
    jump,
    initial: resume,
    zoom: scale,
    query: query ?? "",
    hit,
    hits,
    progress,
    select: setBubble,
    report: flash,
  };
  const modes = edition?.pdf && (
    <div className="modes" role="group" aria-label="Reading view">
      <button className="quiet" aria-pressed={pdf} onClick={() => changeMode("pdf")}>
        PDF
      </button>
      <button className="quiet" aria-pressed={!pdf} onClick={() => changeMode("article")}>
        Article
      </button>
    </div>
  );
  const controls = (documentFile || pageNote) && (
    <FloatingTools engaged={area}>
      {pdf && (
        <div className="pages" role="group" aria-label="Page navigation">
          <input
            aria-label="Page"
            inputMode="numeric"
            autoComplete="off"
            value={pageInput ?? page}
            onFocus={(e) => e.target.select()}
            onChange={(e) => type(e.target.value)}
            onBlur={() => type(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                e.currentTarget.blur();
                return;
              }
              if (e.key === "Enter") {
                const next = Number(e.currentTarget.value);
                if (Number.isInteger(next) && next >= 1 && next <= pages) {
                  setJump({ page: next });
                  focus(null);
                }
                e.currentTarget.blur();
              }
            }}
          />
          <span>of {pages || "–"}</span>
        </div>
      )}
      {pdf && <span className="tool-divider" />}
      <IconButton label="Zoom out" shortcut={commandKey + "−"} onClick={() => zoomBy(-1)}>
        <Minus />
      </IconButton>
      <button
        className="scale"
        aria-label="Reset zoom"
        data-hint="Reset zoom"
        data-keys={commandKey + "0"}
        onClick={() => zoomBy(0)}
      >
        <span>{Math.round(scale * 100)}%</span>
      </button>
      <IconButton label="Zoom in" shortcut={commandKey + "+"} onClick={() => zoomBy(1)}>
        <Plus />
      </IconButton>
      {pdf && (
        <>
          <span className="tool-divider" />
          <IconButton
            label="Select an area"
            className="area-toggle"
            aria-pressed={area}
            onClick={() => {
              close();
              setArea(!area);
            }}
          >
            <Scan />
          </IconButton>
        </>
      )}
    </FloatingTools>
  );
  return (
    <div
      className={
        "reader " +
        (pdf ? "pdf-open " : "") +
        (panel && !desk ? "with-rail " : "") +
        (writing ? (wide ? "writing focus-writing" : "writing") : "")
      }
    >
      <header className="reader-top">
        <div className="reader-leading">
          <a
            className="icon"
            href={back}
            onClick={flush}
            data-hint="Back to library"
            aria-label="Back to library"
          >
            <Back />
          </a>
          {available && (
            <IconButton
              label="Page navigator"
              title="Toggle navigator"
              shortcut={sidebarKeys.primary}
              aria-pressed={navigatorVisible}
              onClick={toggleNavigator}
            >
              <SidebarLeft />
            </IconButton>
          )}
        </div>
        <div className="reader-left">
          {query !== null && (
            <div className="reader-find" role="search">
              <Magnifier />
              <input
                aria-label="Find in paper"
                autoFocus
                placeholder="Find in paper"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  setHit(0);
                  hits(e.target.value.trim() ? null : 0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && total)
                    setHit((hit + (e.shiftKey ? -1 : 1) + total) % total);
                }}
              />
              <span role="status" aria-atomic="true" aria-busy={total === null && !!query.trim()}>
                {query.trim() &&
                  total !== null &&
                  (total ? (
                    <>
                      <b>{hit + 1}</b>
                      {" / "}
                      <b>{total}</b>
                    </>
                  ) : (
                    "0"
                  ))}
              </span>
              <IconButton
                label="Previous result"
                disabled={!total}
                onClick={() => total && setHit((hit + total - 1) % total)}
              >
                <ChevronUp />
              </IconButton>
              <IconButton
                label="Next result"
                disabled={!total}
                onClick={() => total && setHit((hit + 1) % total)}
              >
                <ChevronDown />
              </IconButton>
              <IconButton label="Close find" onClick={resetFind}>
                <X />
              </IconButton>
            </div>
          )}
          {query === null &&
            (documentFile && !waiting ? (
              <button
                className="title-button"
                aria-label="Go to section"
                data-hint={paper.title + " · Go to section"}
                data-keys="O"
                onClick={gotoSection}
              >
                <span className="reading-title">{paper.title}</span>
                <ChevronDown />
              </button>
            ) : (
              <span className="reading-title">{paper.title}</span>
            ))}
        </div>
        <div className="reader-center">{modes}</div>
        <div className="reader-right">
          {documentFile && (
            <IconButton
              label="Find in paper"
              shortcut={commandKey + "F"}
              aria-pressed={query !== null}
              onClick={() => (query === null ? search("") : resetFind())}
            >
              <Magnifier />
            </IconButton>
          )}
          <Menu label="Paper menu" trigger={<More />}>
            <button
              onClick={() =>
                void run(library.patch("papers", paper.id, { starred: !paper.starred }))
              }
            >
              <Star fill={paper.starred ? "currentColor" : "none"} />
              {paper.starred ? "Remove star" : "Star paper"}
            </button>
            {!desk && (
              <button onClick={() => write()}>
                <Plus /> New note
              </button>
            )}
            <button
              disabled={!!desk}
              onClick={() => {
                if (innerWidth <= 850) resetFind();
                setPanel("details");
              }}
            >
              <Info />
              Paper information
            </button>
            <button onClick={() => show({ type: "members", paper })}>
              <FolderInput />
              Organize in folders
            </button>
            {edition?.pdf && (
              <>
                <hr />
                <PDFOptions paper={paper} file={edition.pdf} />
              </>
            )}
            <hr />
            <button onClick={() => show({ type: "switch" })}>
              <Magnifier />
              Switch paper
            </button>
            <button onClick={() => show({ type: "commands" })}>
              <Command />
              Commands
            </button>
            <button onClick={() => show({ type: "settings" })}>
              <FileText />
              Library settings
            </button>
          </Menu>
          {!writing && (
            <IconButton
              label={desk ? "Resume note" : "Highlights and notes"}
              className="notes-toggle"
              aria-pressed={!!panel}
              shortcut={sidebarKeys.secondary}
              onClick={() => toggleSecondary()}
            >
              <SidebarRight />
            </IconButton>
          )}
        </div>
      </header>
      <div className="reader-body">
        {navigatorVisible && (
          <>
            <button
              className="scrim navigator-scrim"
              aria-label="Dismiss navigator"
              onClick={closeNav}
            />
            <aside className="navigator" aria-label="Document navigator" ref={attach} />
          </>
        )}
        <main className="viewport">
          {!waiting && controls}
          {pageNote ? (
            <NotePage note={pageNote} scale={scale} edit={() => write(pageNote)} />
          ) : !documentFile && picture ? (
            <Picture file={picture} key={picture.id} />
          ) : !documentFile || !edition ? (
            <div className="blank no-document">
              <Highlighter />
              <h2>{paper.title}</h2>
              <p>
                {edition?.missing
                  ? "The original file was missing at import."
                  : "This library entry has no readable attachment."}{" "}
                Your notes and metadata are available.
              </p>
              <button
                className="secondary"
                onClick={() =>
                  desk ? revealDesk() : setPanel(notes.length || marks.length ? "notes" : "details")
                }
              >
                {notes.length || marks.length ? "View notes" : "Paper information"}
              </button>
            </div>
          ) : waiting ? (
            <div className="blank no-document">
              <Download />
              <h2>{paper.title}</h2>
              <p>
                This {pdf ? "PDF" : "article"} hasn’t downloaded yet. It will open automatically
                when it arrives.
              </p>
              {session.sync && (
                <button className="secondary" onClick={() => session.sync?.requestSync(0)}>
                  Sync now
                </button>
              )}
            </div>
          ) : (
            <>
              {pdf ? (
                <PDF
                  {...surface}
                  edition={edition}
                  key={edition.id + ":" + edition.pdf?.id}
                  count={pageCount}
                  zoomControls={zoomer}
                  zoomTo={magnify}
                  area={area}
                  setArea={setArea}
                />
              ) : (
                <Article
                  {...surface}
                  openSource={(dest) => {
                    changeMode("pdf");
                    focus(null);
                    setJump(dest);
                  }}
                  edition={edition}
                  key={JSON.stringify([
                    edition.id,
                    articleSource(edition),
                    (articleRef(edition) ?? edition.pdf)?.id,
                    !version(edition) && edition.images?.map((f) => [f.id, f.name]),
                  ])}
                />
              )}
            </>
          )}
        </main>
        {desk && (
          <Desk
            key={desk.id}
            paper={paper}
            target={desk}
            insertion={insertion}
            wide={wide}
            hidden={deskHidden}
            reveal={revealDesk}
            expand={expand}
            finish={(id) => {
              setDesk(undefined);
              insert(undefined);
              expand(false);
              if (id) focus(id);
              if (readable) setPanel("notes");
            }}
          />
        )}
        {shownPanel && !desk && (
          <>
            <button
              aria-label="Dismiss panel"
              className="scrim rail-scrim"
              inert={!panel}
              onClick={() => setPanel(null)}
            />
            <aside className="rail" aria-label="Highlights and details" inert={!panel}>
              {shownPanel === "notes" ? (
                <Notes
                  switchPanel={setPanel}
                  marks={marks}
                  editingMark={editingMark}
                  notes={notes}
                  paper={paper}
                  visit={visit}
                  focused={focused ?? pageNote?.id ?? null}
                  write={write}
                  standalone={!readable}
                />
              ) : (
                <>
                  <RailHeader panel="details" switchPanel={setPanel} />
                  <Details
                    paper={paper}
                    editions={editions}
                    active={edition}
                    choose={changeEdition}
                  />
                </>
              )}
            </aside>
          </>
        )}
      </div>
      {bubble && edition && (
        <SelectionMenu
          key={bubble.mark?.id ?? bubble.quote}
          bubble={bubble}
          protectMark={protectMark}
          paperId={paper.id}
          editionId={edition.id}
          close={close}
          focus={focus}
          quoteNote={(mark) => {
            write();
            insert({ mark, append: deskHidden });
          }}
        />
      )}
    </div>
  );
}
