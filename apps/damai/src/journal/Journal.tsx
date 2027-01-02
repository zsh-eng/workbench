import { EntryMenu, type MenuTarget, type Actions } from "./EntryMenu";
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  RefreshCw,
  FileText,
  Folder,
  Images,
  MapPin,
  MessageCircle,
  MessagesSquare,
  Mic,
  Search as Magnifier,
  SquarePen,
} from "lucide-react";
import { composingKey } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import { openWebsite } from "../shell/navigation";
import type { Controller } from "../shell/controller";
import type { Photo, State } from "../shell/workspace";
import { Lightbox } from "../shell/Lightbox";
import type { Head } from "./store";
import { JournalVault } from "./vault";
import { JournalFiles } from "./Files";
import { documentKey, type DraftWriter } from "./drafts";
import { ReviewDraft, type Selection } from "./ReviewDraft";
import { Icon, Options, Option } from "./controls";
import type { JournalEvent } from "./model";
import { type Kind, describe } from "./stream";
import { SidebarLeft } from "@workbench/workspace-icons";
import { Composer, type ComposerHandle } from "./Composer";
import { Timeline } from "./Timeline";
import { ViewingJournal } from "./Media";
import { DocumentView, type Target } from "./Document";
import { Search } from "./Search";
import { JournalCalendar } from "./Calendar";
import { Pull } from "./Pull";
import { History } from "./History";
import { JournalConnection, Pair } from "./Pair";

const filters = [
  { kind: undefined, name: "All entries", icon: MessagesSquare },
  { kind: "document", name: "Documents", icon: FileText },
  { kind: "photos", name: "Photos", icon: Images },
  { kind: "voice", name: "Voice", icon: Mic },
  { kind: "place", name: "Places", icon: MapPin },
  { kind: "text", name: "Text", icon: MessageCircle },
] as const;
const s = stylex.create({
  page: {
    position: "absolute",
    inset: 0,
    display: "flex",
    backgroundColor: t.canvas,
  },
  hidden: { visibility: "hidden", pointerEvents: "none" },
  column: {
    display: "flex",
    flexDirection: "column",
    flex: "1 1 0",
    minWidth: 0,
    minHeight: 0,
    position: "relative",
  },
  desktopSpot: { marginInlineStart: 0, marginInlineEnd: "auto" },
  desktopTitle: {
    fontSize: 15,
    letterSpacing: "-.022em",
    fontWeight: 595,
    minHeight: 32,
    paddingInline: 7,
    borderRadius: d.m,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  desktopPanel: { left: 0, transform: "none", zIndex: 1 },
  header: {
    display: "flex",
    alignItems: "center",
    height: 49,
    flexShrink: 0,
    paddingInline: 12,
    gap: 4,
    backgroundColor: t.canvas,
    position: "relative",
    zIndex: 4,
  },
  spot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    marginInline: "auto",
    position: "relative",
  },
  phone: { paddingInline: 6, height: 50, touchAction: "pan-x" },
  toStart: { display: "contents" },
  phoneStart: { display: "flex", position: "absolute", left: 8, top: 3 },
  shortcut: {
    position: "absolute",
    right: 8,
    top: 3,
  },
  continue: {
    display: "flex",
    alignItems: "center",
    gap: 7,
    fontSize: d.ui,
    fontWeight: 510,
    lineHeight: "20px",
    padding: "4px 8px",
    borderRadius: 7,
    color: t.accent,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  phoneTitle: {
    display: "flex",
    gap: 5,
    alignItems: "center",
    fontSize: 17,
    fontWeight: 595,
    minHeight: 44,
    letterSpacing: "-.021em",
  },
  chevron: { color: t.faint },
  panel: {
    position: "absolute",
    top: "calc(100% + 2px)",
    left: "50%",
    transform: "translateX(-50%)",
  },
  bar: { height: "calc(var(--chrome-bottom,66px) + env(safe-area-inset-bottom))", flexShrink: 0 },
  inactive: { display: "none" },
  parked: { visibility: "hidden", pointerEvents: "none", position: "absolute", inset: 0 },
  warning: {
    color: t.danger,
    fontSize: d.ui,
    textAlign: "center",
    padding: "7px 18px",
    backgroundColor: t.panel,
  },
  fail: {
    margin: "auto",
    textAlign: "center",
    padding: 20,
    display: "flex",
    alignItems: "center",
    flexDirection: "column",
    gap: 15,
  },
});
type Props = {
  c?: Controller;
  state: Pick<State, "settings" | "mobile" | "journal" | "journalOverlay"> & {
    sidebar: { open: boolean };
  };
  keyboard: boolean;
  retryNotes?: () => void;
  fault?: (message: string) => void;
};
export default function JournalView(props: Props) {
  const [handle, set] = useState<JournalVault>();
  const [issue, warn] = useState("");
  useEffect(() => {
    let live = true,
      open: JournalVault | undefined;
    void JournalVault.open().then(
      (db) => {
        if (live) {
          open = db;
          set(db);
        } else db.close();
      },
      (e) => warn(describe(e)),
    );
    return () => {
      live = false;
      open?.close();
    };
  }, []);
  if (!handle)
    return props.state.journal ? (
      <div {...stylex.props(s.page)}>
        {issue && (
          <div {...stylex.props(s.fail)}>
            <span role="alert">{issue}</span>
            <button onClick={() => (props.c ? props.c.run("journal.notes") : props.retryNotes?.())}>
              Return to Notes
            </button>
          </div>
        )}
      </div>
    ) : null;
  return <Workspace vault={handle} {...props} />;
}
type Edit = Selection & { writer: DraftWriter; session: number };
function Workspace({
  c,
  state,
  keyboard,
  vault,
  retryNotes,
  fault,
}: Props & { vault: JournalVault }) {
  const db = vault.journal;
  const { mobile, sidebar } = state;
  const active = !!state.journal;
  const [kind, filter] = useState<Kind>();
  const [menu, show] = useState(false),
    [panel, browse] = useState<"search" | "files">();
  const browsing = !!panel,
    search = panel === "search";
  const [photo, view] = useState<Photo>();
  const [calendar, showCalendar] = useState<string>();
  const [startSlot, setStartSlot] = useState<HTMLDivElement | null>(null);
  const [wire] = useState(() => new JournalConnection(db));
  useEffect(() => wire.start(), [wire]);
  const [target, menuAt] = useState<MenuTarget>();
  const dismissMenu = useCallback(() => menuAt(undefined), []);
  const [history, versions] = useState<{ id: string }>();
  const [returnTo, remember] = useState<"search" | NonNullable<ReturnType<Timeline["visible"]>>>();
  const [pair, pairing] = useState(false);
  // A revision identifies content, not an editor session. Opening the same
  // revision again can replace a resumed draft with a different writer.
  const session = useRef(0);
  const workspace = useRef<DocumentView>(null);
  const message = useRef<ComposerHandle>(null);
  const revision = useRef<ComposerHandle>(null);
  const [doc, setDocument] = useState<Target & { session: number }>();
  const write = useCallback((target?: Target) => {
    setDocument(target ? { ...target, session: ++session.current } : undefined);
  }, []);
  const [edit, change] = useState<Edit>();
  const [selection, setSelection] = useState<Selection>();
  const pending = useRef<Selection | undefined>(undefined);
  const select = useCallback((next?: Selection) => {
    pending.current = next;
    setSelection(next);
  }, []);
  // A sidebar click can overtake a draft lookup or the editor's final
  // write. Only the most recent navigation may replace a mounted editor.
  const navigate = useCallback(
    (next: () => void) => {
      select();
      versions(undefined);
      const ticket = ++session.current;
      if (!workspace.current) next();
      else
        void workspace.current.leaveTo(() => {
          if (ticket === session.current) next();
        });
    },
    [select],
  );
  if (!active && selection) setSelection(undefined);
  if (!active && menu) show(false);
  useLayoutEffect(() => {
    if (!active) {
      session.current++;
      pending.current = undefined;
    }
  }, [active]);
  if (!active && target) menuAt(undefined);
  if (!active && pair) pairing(false);
  if (!active && history) versions(undefined);
  const sync = () => {
    versions(undefined);
    select();
    show(false);
    pairing(true);
  };
  const index = kind === "document";
  const [unfinished, setUnfinished] = useState(false);
  useEffect(() => {
    if (!active || !index || doc) return;
    let live = true;
    const check = () =>
      void db
        .draft(documentKey())
        .then((draft) => {
          if (live) setUnfinished(!!draft);
        })
        .catch(() => {});
    check();
    window.addEventListener("focus", check);
    return () => {
      live = false;
      window.removeEventListener("focus", check);
    };
  }, [active, db, index, doc]);

  const list = useRef<Timeline>(null);
  const current = filters.find((f) => f.kind === kind)!.name;
  const overlay = !!(
    (history && mobile) ||
    photo ||
    doc ||
    browsing ||
    pair ||
    selection ||
    calendar
  );
  const error = useCallback(
    (message: string) => {
      if (c) c.w.notify(message, true);
      else fault?.(message);
    },
    [c, fault],
  );
  const closePhoto = useCallback(() => view(undefined), []);
  const prepareForUnload = useCallback(
    async (signal?: AbortSignal) => {
      const ticket = session.current;
      // A CodeMirror transaction (e.g. external drop) can edit the document
      // without a browser input event while another writer is still saving.
      const document = workspace.current;
      const version = document?.editVersion;
      const current = () =>
        !signal?.aborted &&
        ticket === session.current &&
        !c?.w.state.journal &&
        document === workspace.current &&
        document?.editVersion === version;
      // A short edit, a new message and a Markdown document may all
      // have their own writer, even when none is currently visible.
      if (document && !(await document.leaveTo())) {
        if (current()) c?.run("journal.recover");
        return false;
      }
      for (const composer of [revision, message]) {
        if (!current()) return false;
        try {
          await composer.current?.flush();
        } catch (e) {
          if (current()) {
            // Reveal the failed writer. Only close editors that have
            // already confirmed their own draft was saved.
            write();
            browse(undefined);
            filter((k) => (k === "document" ? undefined : k));
            if (composer === message) change(undefined);
            c?.run("journal.recover");
            error(describe(e));
          }
          return false;
        }
      }
      return current();
    },
    [c, error, write],
  );
  useLayoutEffect(() => c?.w.registerJournalGuard(prepareForUnload), [c, prepareForUnload]);
  const retry = async () => {
    show(false);
    // The fallback stays interactive while saving. A later keystroke or
    // action can change an editor we've already flushed. Cancel that reload.
    const request = new AbortController();
    const cancel = () => request.abort();
    for (const type of ["pointerdown", "click", "keydown", "beforeinput", "input", "paste"])
      window.addEventListener(type, cancel, { capture: true, signal: request.signal });
    try {
      if ((await prepareForUnload(request.signal)) && !request.signal.aborted) retryNotes?.();
    } catch (e) {
      error(describe(e));
    } finally {
      cancel();
    }
  };
  const open = useCallback(
    (head: Head) => {
      versions(undefined);
      select({ row: head.event });
    },
    [select],
  );
  const cancelSelection = useCallback(() => select(), [select]);
  const actions = useCallback<Actions>(
    (head, anchor, point, inspect) => {
      select();
      if (inspect) versions({ id: head.event.message });
      else menuAt({ head, anchor, point });
    },
    [select],
  );
  // Escape, Android Back and choosing a different entry can all unmount
  // the active edit. A failed write leaves this window with the only copy.
  const leaveEdit = useCallback(
    async (next: () => void) => {
      const ticket = session.current;
      const writer = edit?.writer;
      const before = writer?.current;
      try {
        if (writer) await writer.flush();
        if (writer?.current === before && ticket === session.current) next();
      } catch (e) {
        error(describe(e));
      }
    },
    [edit, error],
  );
  const editSelected = useCallback(
    (selected: Selection, writer: DraftWriter) => {
      if (pending.current !== selected) return;
      if (selected.row.body.kind === "document") {
        navigate(() => write({ ...selected, writer }));
        return;
      }
      select();
      // The previous entry stays editable while the lookup is pending.
      // Its last keystroke may have lost ownership in another window.
      void leaveEdit(() => {
        const next = { ...selected, writer, session: ++session.current };
        change((current) => (current === edit ? next : current));
      });
    },
    [edit, leaveEdit, write, navigate, select],
  );
  const editEntry = (row: JournalEvent, parents?: JournalEvent[]) => {
    versions(undefined);
    const start = () => select({ row, parents });
    if (row.body.kind === "document") start();
    else void leaveEdit(start);
  };
  const cancel = useCallback(() => {
    void leaveEdit(() => change((value) => (value === edit ? undefined : value)));
  }, [leaveEdit, edit]);
  const compose = useCallback(() => {
    navigate(() => {
      show(false);
      browse(undefined);
      write({});
    });
  }, [write, navigate]);
  const choose = useCallback(
    (k?: Kind) => {
      show(false);
      navigate(() => {
        write();
        browse(undefined);
        remember(undefined);
        filter(k);
      });
    },
    [write, navigate],
  );
  const goAll = useCallback(() => choose(), [choose]);
  const dates = useCallback(
    (iso?: string) => {
      show(false);
      browse(undefined);
      select();
      versions(undefined);
      showCalendar(iso ?? list.current?.recordedDate() ?? "today");
    },
    [select],
  );
  const restore = useCallback(() => {
    if (returnTo === "search") {
      browse("search");
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>("[data-journal] [data-search-hit=true]")
          ?.focus({ preventScroll: true }),
      );
    } else if (returnTo) void list.current?.restorePosition(returnTo);
    remember(undefined);
  }, [returnTo]);
  const jump = useCallback(
    (head: Head) => {
      remember(search ? "search" : (list.current?.visible() ?? undefined));
      showCalendar(undefined);
      browse(undefined);
      const current = list.current;
      requestAnimationFrame(() => {
        if (current && current === list.current) void current.jump(head);
      });
    },
    [search],
  );
  // A reply can point outside the current filter. Wait for the new list
  // to mount before asking it to load the original message’s neighborhood.
  const original = useRef<Head | undefined>(undefined);
  useLayoutEffect(() => {
    if (!kind && original.current) {
      void list.current?.jump(original.current);
      original.current = undefined;
    }
  }, [kind]);
  const follow = useCallback(
    (head: Head) => {
      if (!kind || kind === head.event.body.kind) void list.current?.jump(head);
      else {
        original.current = head;
        filter(undefined);
      }
    },
    [kind],
  );
  const reply = (row: JournalEvent) => {
    if (!message.current?.reply(row)) return false;
    browse(undefined);
    if (index) filter(undefined);
    return true;
  };
  const startSearch = useCallback(() => {
    if (photo || pair || calendar || document.querySelector("dialog[open]")) return;
    navigate(() => {
      write();
      show(false);
      browse("search");
    });
  }, [photo, pair, calendar, navigate, write]);
  // Each completion owns only its own editor. A slow media send can
  // finish underneath a newer edit, search, or Markdown document.
  const revealNew = (e: JournalEvent) => {
    if (e.parents.length) return;
    if (kind && kind !== e.body.kind) filter((current) => (current === kind ? undefined : current));
    requestAnimationFrame(() => void list.current?.newest(e.message));
  };
  useLayoutEffect(() => {
    if (!active) return;
    if (c && !!state.journalOverlay !== overlay) c.w.update({ journalOverlay: overlay });
  }, [active, c, overlay, state.journalOverlay]);
  useEffect(() => {
    if (!active) return;
    const latest = () =>
      navigate(() => {
        write();
        show(false);
        browse(undefined);
        void list.current?.newest();
      });
    const back = (e: Event) => {
      if (e.defaultPrevented) return;
      if (target) dismissMenu();
      else if (calendar) showCalendar(undefined);
      else if (selection) select(undefined);
      else if (pair) pairing(false);
      else if (photo) view(undefined);
      else if (history) versions(undefined);
      else if (menu) show(false);
      else if (!doc && browsing) browse(undefined);
      else if (doc || (edit && !index)) return;
      else if (returnTo) restore();
      else if (kind) filter(undefined);
      else return;
      e.preventDefault();
    };
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        composingKey(e) ||
        doc ||
        photo ||
        history ||
        pair ||
        selection ||
        calendar
      )
        return;
      if (e.key === "Escape") {
        if (menu || browsing || (returnTo && !edit)) back(e);
        else if (edit && !index) {
          e.preventDefault();
          cancel();
        }
      } else if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === "f" || key === "k") {
          e.preventDefault();
          startSearch();
        }
        if (key === "n") {
          e.preventDefault();
          compose();
        }
      }
    };
    window.addEventListener("damai:journal-back", back);
    window.addEventListener("damai:journal-latest", latest);
    window.addEventListener("damai:journal-search", startSearch);
    window.addEventListener("damai:journal-document", compose);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("damai:journal-back", back);
      window.removeEventListener("damai:journal-latest", latest);
      window.removeEventListener("damai:journal-search", startSearch);
      window.removeEventListener("damai:journal-document", compose);
      window.removeEventListener("keydown", key);
    };
  }, [
    active,
    target,
    dismissMenu,
    cancel,
    calendar,
    navigate,
    select,
    write,
    index,
    compose,
    doc,
    edit,
    history,
    kind,
    menu,
    photo,
    browsing,
    startSearch,
    restore,
    returnTo,
    pair,
    selection,
  ]);
  useLayoutEffect(() => {
    // Documents keeps the composer mounted to preserve its unsent draft.
    // Leaving it out of sight must retire permission requests, recording
    // and preview audio just like leaving Journal altogether.
    if (active && !overlay && !index)
      return () => {
        window.dispatchEvent(new Event("damai:journal-stop"));
      };
  }, [active, overlay, index]);
  const categories = filters.map(({ kind: k, name, icon }, i) => (
    <Option
      glyph={icon}
      label={name}
      key={i}
      chosen={!browsing && kind === k}
      aria-pressed={!browsing && kind === k}
      onClick={() => choose(k)}
    />
  ));
  const navigation = (
    <>
      {!mobile && c && !sidebar.open && (
        <Icon glyph={SidebarLeft} label="Show sidebar" onClick={() => c.run("view.sidebar")} />
      )}
      {!mobile && c && (
        <Icon glyph={ArrowLeft} label="Back to Notes" onClick={() => c.run("journal.notes")} />
      )}
      {!mobile && retryNotes && (
        <Icon glyph={ArrowLeft} label="Retry Notes" onClick={() => void retry()} />
      )}
      <div {...stylex.props(s.spot, !mobile && s.desktopSpot)}>
        <button
          {...stylex.props(s.phoneTitle, !mobile && s.desktopTitle)}
          aria-label={mobile ? undefined : "Browse Journal"}
          aria-expanded={menu}
          onClick={() => show(!menu)}
        >
          {panel === "files" && !doc ? "Files" : kind ? current : "Journal"}
          <ChevronDown size={14} strokeWidth={2} {...stylex.props(s.chevron)} />
        </button>
        {menu && (
          <div {...stylex.props(s.panel, !mobile && s.desktopPanel)}>
            <Options label="Browse Journal" dismiss={() => show(false)}>
              {mobile && <Option glyph={Magnifier} label="Search Journal" onClick={startSearch} />}
              {mobile && (
                <Option glyph={CalendarDays} label="Jump to date" onClick={() => dates()} />
              )}
              {categories}
              <Option
                glyph={Folder}
                label="Files"
                chosen={panel === "files"}
                onClick={() => {
                  show(false);
                  navigate(() => {
                    write();
                    remember(undefined);
                    browse("files");
                  });
                }}
              />
              {mobile && retryNotes && (
                <Option glyph={ArrowLeft} label="Retry Notes" onClick={() => void retry()} />
              )}
              <Option glyph={RefreshCw} label="Sync & backup" onClick={sync} />
            </Options>
          </div>
        )}
      </div>
      {!mobile && !browsing && (
        <Icon glyph={Magnifier} label="Search Journal" onClick={startSearch} />
      )}
      {!mobile && (doc || !(index && unfinished)) && (
        <Icon glyph={SquarePen} label="New document" onClick={compose} />
      )}
    </>
  );
  const editorActive = active && !overlay;

  const blocked = !!(pair || (mobile && history));
  return (
    <div
      data-journal=""
      onClick={(event) => {
        const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[data-external]");
        if (!anchor || event.defaultPrevented) return;
        event.preventDefault();
        void openWebsite(anchor.href, error);
      }}
      {...stylex.props(s.page, !active && s.hidden)}
      inert={!active}
      aria-hidden={!active}
    >
      <main {...stylex.props(s.column)} aria-label="Journal" inert={blocked}>
        <div {...stylex.props(s.column, !!doc && s.parked)} inert={!!doc}>
          {mobile && editorActive && !menu && !keyboard && <Pull open={startSearch} />}
          <header {...stylex.props(s.header, mobile && s.phone)}>
            {returnTo && !browsing && (
              <Icon
                glyph={ArrowLeft}
                label={returnTo === "search" ? "Back to search" : "Back to previous entry"}
                onClick={restore}
              />
            )}
            {!doc && navigation}
            {index && !browsing && mobile && (
              <div {...stylex.props(s.shortcut)}>
                <Icon
                  glyph={SquarePen}
                  label={unfinished ? "Resume draft" : "New document"}
                  onClick={compose}
                />
              </div>
            )}
            {index && !browsing && unfinished && !mobile && (
              <button {...stylex.props(s.continue)} onClick={compose}>
                <SquarePen size={15} strokeWidth={1.7} aria-hidden />
                Continue writing
              </button>
            )}
            {index && !browsing && (
              <div ref={setStartSlot} {...stylex.props(s.toStart, mobile && s.phoneStart)} />
            )}
            {!mobile && !browsing && (
              <Icon
                glyph={CalendarDays}
                size={17}
                label="Jump to date"
                data-calendar-trigger=""
                onClick={() => dates()}
              />
            )}
          </header>
          <div {...stylex.props(s.column, browsing && s.parked)} inert={browsing}>
            <ViewingJournal.Provider value={active && !doc && !browsing}>
              {/* A pending date jump belongs to one filter, including during its async page reads. */}
              <Timeline
                key={kind ?? "all"}
                ref={list}
                active={editorActive}
                inspecting={history?.id}
                db={db}
                photo={view}
                edit={open}
                actions={actions}
                follow={follow}
                error={error}
                kind={kind}
                goAll={goAll}
                dates={dates}
                startSlot={startSlot}
                compose={compose}
                unfinished={unfinished}
              />
            </ViewingJournal.Provider>
            <div {...stylex.props((!!edit || index) && s.inactive)}>
              <Composer
                ref={message}
                db={db}
                mobile={mobile}
                active={editorActive && !edit && !index}
                cancel={cancel}
                sent={revealNew}
                newDocument={compose}
                fault={error}
              />
            </div>
            {edit && (
              <div {...stylex.props(index && s.inactive)}>
                <Composer
                  key={edit.session}
                  ref={revision}
                  db={db}
                  edit={edit.row}
                  writer={edit.writer}
                  parents={edit.parents}
                  mobile={mobile}
                  active={editorActive && !index}
                  cancel={cancel}
                  sent={() => change((current) => (current === edit ? undefined : current))}
                  newDocument={compose}
                  fault={error}
                />
              </div>
            )}
            {c && mobile && !keyboard && <div {...stylex.props(s.bar)} aria-hidden />}
          </div>
          {active && !doc && panel === "files" && (
            <JournalFiles
              vault={vault}
              open={open}
              cancelOpen={cancelSelection}
              close={() => {
                cancelSelection();
                browse(undefined);
              }}
            />
          )}
          {(search || returnTo === "search") && (
            <div {...stylex.props(s.column, !search && s.parked)} inert={!search}>
              <Search db={db} kind={kind} close={() => browse(undefined)} jump={jump} />
            </div>
          )}
        </div>
        {doc && (
          <DocumentView
            ref={workspace}
            key={doc.session}
            vault={vault}
            target={doc}
            navigation={!mobile && navigation}
            mobile={mobile}
            settings={state.settings}
            close={() => {
              write(undefined);
              if (doc.readOnly && doc.row) versions({ id: doc.row.message });
            }}
            sent={(event) => {
              setDocument((current) => (current === doc ? undefined : current));
              revealNew(event);
            }}
            revise={editEntry}
            history={(id) => versions({ id })}
          />
        )}
      </main>
      {active && target && (
        <EntryMenu
          target={target}
          db={db}
          mobile={mobile}
          close={dismissMenu}
          error={error}
          notify={(msg) => c?.w.notify(msg)}
          reply={edit || doc ? undefined : reply}
          history={() => versions({ id: target.head.event.message })}
          edit={editEntry}
        />
      )}
      {active && history && (
        <History
          vault={vault}
          mobile={mobile}
          {...history}
          key={history.id}
          close={() => versions(undefined)}
          preview={(target) => {
            versions(undefined);
            navigate(() => write(target));
          }}
          edit={editEntry}
        />
      )}
      {active && selection && (
        <ReviewDraft
          db={db}
          selection={selection}
          mobile={mobile}
          open={editSelected}
          cancel={cancelSelection}
          fault={error}
        />
      )}
      {active && calendar && (
        <JournalCalendar
          db={db}
          mobile={mobile}
          kind={kind}
          anchor={calendar}
          close={() => showCalendar(undefined)}
          jump={jump}
        />
      )}
      {active && pair && <Pair wire={wire} mobile={mobile} close={() => pairing(false)} />}
      <Lightbox photo={active ? photo : undefined} dismiss={closePhoto} />
    </div>
  );
}
