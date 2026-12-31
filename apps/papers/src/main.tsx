import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import "@workbench/workspace-icons/hints.css";
import { installHints } from "@workbench/workspace-icons/hints";
import { createRoot } from "react-dom/client";
import { useOffline } from "./offline";
import { FileUp, LoaderCircle, X } from "lucide-react";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-400-italic.css";
import "@fontsource/inter/latin-500-italic.css";
import "@fontsource/inter/latin-600-italic.css";
import "./style.css";
import { start, type Session } from "./sync";
import { AppContext, route, type Feedback, type Popup } from "./context";
import { message } from "./library";
import { LibraryView } from "./LibraryView";
import { sidebarKey } from "./sidebars";
import { Dialogs } from "./Dialogs";
import { importFiles } from "./ingest";
import { Delayed, IconButton, Modal, useExit, usePreference } from "./ui";

import { Reader, prepareReader, whenIdle } from "./views";
// Keyboard paths are immediate. Change the input attribute only when the
// modality changes, never on pointer movement or repeated key presses.
document.addEventListener(
  "pointerdown",
  () => {
    if (!document.documentElement.hasAttribute("data-pointer"))
      document.documentElement.setAttribute("data-pointer", "");
  },
  true,
);
document.addEventListener(
  "keydown",
  () => document.documentElement.removeAttribute("data-pointer"),
  true,
);
const savedTheme = localStorage.getItem("papers:theme");
if (savedTheme === "dark" || savedTheme === "light")
  document.documentElement.dataset.theme = savedTheme;
if (location.hash.startsWith("#/paper/")) prepareReader(true);
const disposeHints = installHints(document);
import.meta.hot?.dispose(disposeHints);
const root = createRoot(document.getElementById("root")!);
interface InstallEvent extends Event {
  prompt(): Promise<void>;
}
let installEvent: InstallEvent | undefined;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e as InstallEvent;
});
function App({ session }: { session: Session }) {
  const { library } = session;
  const data = useSyncExternalStore(library.subscribe, library.snapshot);
  const hasDocuments = !!data.editions.length;
  const hasPdfs = data.editions.some((e) => e.pdf);
  useEffect(() => {
    if (hasDocuments) return whenIdle(() => prepareReader(hasPdfs));
  }, [hasDocuments, hasPdfs]);
  const [view, navigate] = useState(() => route(location.hash));
  const [shelf, setShelf] = useState(() => (view.page === "paper" ? route("") : view));
  const [dialog, setDialog] = useState<{ popup: Popup; hash: string } | null>(null);
  const popup = dialog?.popup;
  const show = useCallback((value: Popup | null) => {
    setDialog(value ? { popup: value, hash: location.hash } : null);
  }, []);
  const [confirmation, set] = useState<Feedback | undefined>(
    session.notice ? { text: session.notice } : undefined,
  );
  // A rapid succession of removals must be reversible one by one. A
  // transient confirmation (e.g. copying a link) never consumes an Undo.
  const [restores, setRestores] = useState<Feedback[]>([]);
  const notice = restores.at(-1) ?? confirmation;
  const toast = useExit(notice ?? null);
  const [problem, report] = useState("");
  const [drag, setDrag] = useState(false);
  const [busy, progress] = useState("");
  const [theme, changeTheme] = usePreference("theme", "system", [
    "system",
    "light",
    "dark",
  ] as const);
  const [install, offer] = useState<() => void>();
  const flash = useCallback((text: string) => set({ text }), []);
  const editing = useCallback(() => !!library.beforeLeave, [library]);
  const { offline, update } = useOffline(flash, editing);
  const run = useCallback(
    async (task: Promise<unknown>, success?: string | Feedback) => {
      try {
        await task;
        if (typeof success === "string") flash(success);
        else if (success?.undo) {
          set(undefined);
          setRestores((items) => [...items, success]);
        } else if (success) set(success);
        return true;
      } catch (error) {
        report(message(error));
        return false;
      }
    },
    [flash],
  );
  useEffect(() => {
    function showOffer() {
      if (installEvent)
        offer(() => () => {
          void installEvent?.prompt();
          offer(undefined);
          installEvent = undefined;
        });
    }
    showOffer();
    window.addEventListener("beforeinstallprompt", showOffer);
    return () => window.removeEventListener("beforeinstallprompt", showOffer);
  }, [flash]);
  useEffect(() => {
    if (!confirmation) return;
    const id = setTimeout(() => set(undefined), 3800);
    return () => clearTimeout(id);
  }, [confirmation]);
  useEffect(() => {
    if (!restores.length) return;
    const id = setTimeout(() => setRestores([]), 6500);
    return () => clearTimeout(id);
  }, [restores]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector("meta[name=theme-color]")
      ?.setAttribute(
        "content",
        getComputedStyle(document.documentElement).getPropertyValue("--bg"),
      );
  }, [theme]);
  useEffect(() => {
    let previous = location.href;
    async function change() {
      const url = location.href;
      const allowed = library.beforeLeave ? await library.beforeLeave() : true;
      if (location.href !== url) return;
      if (!allowed) {
        history.replaceState(null, "", previous);
        return;
      }
      previous = url;
      const next = route(location.hash);
      // Leave undo available across navigation. Ordinary confirmations
      // belong to the previous screen and can obscure the note controls.
      set(undefined);
      if (next.page !== "paper") setShelf(next);
      // A fast shortcut can open a new dialog after the URL has changed
      // but before the browser delivers the hashchange notification.
      const hash = location.hash;
      setDialog((current) => (current?.hash === hash ? current : null));
      navigate(next);
    }
    const update = () => void change();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [library]);
  const paper = view.page === "paper" ? data.papers.find((p) => p.id === view.id) : undefined;
  useEffect(() => {
    document.title = paper ? paper.title + " · Papers" : "Papers";
  }, [paper]);
  const receive = useCallback(
    async (files: File[]) => {
      if (!files.length || busy || popup?.type === "write" || library.beforeLeave) return;
      show(null);
      const current = route(location.hash);
      const target = current.page === "paper" ? shelf : current;
      await run(
        importFiles(
          library,
          files,
          progress,
          target.page === "folder" && library.snapshot().folders.some((f) => f.id === target.id)
            ? target.id
            : undefined,
        ).then(flash),
      );
      progress("");
    },
    [busy, library, run, shelf, flash, show, popup?.type],
  );
  function pick() {
    if (!busy) document.getElementById("file-input")?.click();
  }
  const undo = useCallback(() => {
    if (!notice?.undo) return;
    set(undefined);
    setRestores((items) => items.filter((item) => item !== notice));
    void run(notice.undo(), restores.length === 1 ? "Undone" : undefined);
  }, [notice, restores.length, run]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        document.querySelector("dialog[open]")
      )
        return;
      const mod = e.metaKey || e.ctrlKey;
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.matches("input, textarea, select") || e.target.isContentEditable);
      if (mod && e.shiftKey && e.key.toLowerCase() === "p" && !typing) {
        e.preventDefault();
        show({ type: "commands" });
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "l" && !typing) {
        e.preventDefault();
        location.hash = "#/library";
      } else if (mod && !e.shiftKey && e.key === "o" && !busy && !typing) {
        e.preventDefault();
        document.getElementById("file-input")?.click();
      } else if (e.key === "?" && !typing && !mod) {
        e.preventDefault();
        show({ type: "keys" });
      } else if (mod && e.key === "z" && !e.shiftKey && !typing && notice?.undo) {
        e.preventDefault();
        undo();
      }
    }
    document.addEventListener("keydown", sidebarKey, true);
    window.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("keydown", sidebarKey, true);
      window.removeEventListener("keydown", keys);
    };
  }, [notice, busy, undo, show]);
  useEffect(() => {
    function dragOver(e: DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        if (!library.beforeLeave && popup?.type !== "write") setDrag(true);
      }
    }
    function leave(e: DragEvent) {
      if (!e.relatedTarget) setDrag(false);
    }
    function drop(e: DragEvent) {
      e.preventDefault();
      setDrag(false);
      if (e.dataTransfer?.files.length) void receive([...e.dataTransfer.files]);
    }
    function warn(e: BeforeUnloadEvent) {
      if (busy) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("dragover", dragOver);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("beforeunload", warn);
    };
  }, [receive, busy, library, popup?.type]);
  function prepare(e: {
    target: EventTarget;
    type: string;
    pointerType?: string;
    button?: number;
  }) {
    if (!(e.target instanceof Element)) return;
    const link = e.target.closest<HTMLAnchorElement>('a[href^="#/paper/"]');
    if (!link) return;
    prepareReader(hasPdfs);
    // Pointer-over fires during scroll. Reserve worker startup for a
    // deliberate press, and never turn a touch fling into background work.
    if (e.type !== "pointerdown" || e.button !== 0 || e.pointerType === "touch") return;
    const id = route(link.hash).id;
    if (data.editions.some((edition) => edition.paperId === id && edition.pdf))
      void import("./reader/pdf").then(({ prepareParser }) => prepareParser()).catch(() => {});
  }
  const back = "#/" + shelf.page + (shelf.id ? "/" + shelf.id : "");
  return (
    <AppContext.Provider
      value={{ session, data, show, flash, run, theme, changeTheme, offline, install, update }}
    >
      <div
        hidden={view.page === "paper"}
        onFocusCapture={prepare}
        onPointerOver={prepare}
        onPointerDownCapture={prepare}
      >
        <LibraryView view={shelf} />
      </div>
      {view.page === "paper" && !data.restored ? (
        <div className="blank">
          <h2>Restoring library</h2>
          <p>Waiting for your notes and reading position.</p>
          <a className="secondary" href={back}>
            Back to library
          </a>
        </div>
      ) : paper ? (
        <Reader
          key={[paper.id, view.mark, view.note, view.edition, view.find].join(":")}
          paper={paper}
          back={back}
          view={view}
        />
      ) : (
        view.page === "paper" && (
          <div className="blank">
            <h2>Paper unavailable</h2>
            <p>Check that this library has finished syncing.</p>
            <a className="primary" href={back}>
              Back to library
            </a>
          </div>
        )
      )}
      {popup && <Dialogs popup={popup} pick={pick} />}
      <input
        id="file-input"
        type="file"
        accept=".pdf,.papers,.txt,.md,.markdown,.html,.htm"
        hidden
        multiple
        onChange={(e) => {
          void receive(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {drag && !popup && (
        <div className="dropping">
          <FileUp />
          Drop to add to Papers
        </div>
      )}
      {busy && (
        <Delayed>
          <div className="import-progress" role="status">
            <LoaderCircle />
            <div>
              <strong>Adding to your library</strong>
              <span>{busy}</span>
            </div>
          </div>
        </Delayed>
      )}
      {toast && !busy && (
        <div className="toast" role="status" inert={!notice}>
          {toast.undo && confirmation && <div className="toast-extra">{confirmation.text}</div>}
          {toast.text}
          {toast.undo && (
            <button className="undo" aria-label="Undo" onClick={undo}>
              Undo{restores.length > 1 && " (" + restores.length + ")"}
            </button>
          )}
          <IconButton
            label="Dismiss"
            onClick={() => {
              set(undefined);
              if (toast.undo) setRestores((items) => items.filter((item) => item !== notice));
            }}
          >
            <X />
          </IconButton>
        </div>
      )}
      {(problem || data.error) && (
        <Modal title="Couldn’t complete that action" close={() => report("")}>
          <p role="alert">{problem || data.error}</p>
          {data.error && (
            <button className="secondary" onClick={() => location.reload()}>
              Reload
            </button>
          )}
        </Modal>
      )}
    </AppContext.Provider>
  );
}
root.render(
  <Delayed>
    <div className="opening" role="status">
      Opening Papers…
    </div>
  </Delayed>,
);
void start()
  .then((session) => root.render(<App session={session} />))
  .catch((error) => {
    root.render(
      <div className="blank">
        <h2>Couldn’t open Papers</h2>
        <p>{message(error)}</p>
        <button className="secondary" onClick={() => location.reload()}>
          Try again
        </button>
      </div>,
    );
  });
