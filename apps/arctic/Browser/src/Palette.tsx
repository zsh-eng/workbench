import {
  ArrowRight,
  ListOrdered,
  Clock,
  FileText,
  Highlighter,
  Moon,
  Settings as SettingsIcon,
  Sun,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { folders, type Article } from "./articles";
import { updateSettings, useSettings } from "./settings";
import { useArticles } from "./state";

/*
 * ⌘K: one field for nearly everything, after Matter for Web's. It finds an
 * article by its title or its site, goes to a folder or a page, and changes
 * the light. Arrows move, Return runs, Escape closes. A page can add its own
 * commands while it is shown (usePaletteCommands): the reader adds what
 * applies to the article in view.
 */

let open = false;
const listeners = new Set<() => void>();
const setOpen = (next: boolean) => {
  open = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function openPalette() {
  setOpen(true);
}

export interface PaletteCommand {
  id: string;
  label: string;
  icon?: ReactNode;
  keys?: string;
  run: () => void;
}

const extra = new Set<PaletteCommand[]>();
/** Commands for the page in view, first in the list while it is shown. */
export function usePaletteCommands(commands: PaletteCommand[]) {
  useEffect(() => {
    extra.add(commands);
    return () => {
      extra.delete(commands);
    };
  }, [commands]);
}

type Row =
  | { kind: "command"; command: PaletteCommand }
  | { kind: "article"; article: Article };

/** A key typed into a field, a menu or a dialog is that control's. */
export function typing(event: KeyboardEvent) {
  return Boolean(
    (event.target as HTMLElement).closest(
      "input, textarea, select, [contenteditable], [role=menu], [role=dialog], [role=listbox]",
    ),
  );
}

export function Palette() {
  const shown = useSyncExternalStore(subscribe, () => open);
  const navigate = useNavigate();
  // ⌘K anywhere. G then 1 to 4 goes to a folder.
  useEffect(() => {
    let go: number | undefined;
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(!open);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event))
        return;
      if (event.key === "g") {
        go = event.timeStamp;
        return;
      }
      const folder = folders[Number(event.key) - 1];
      if (folder && go !== undefined && event.timeStamp - go < 1200) {
        event.preventDefault();
        navigate(folder.path);
      }
      go = undefined;
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [navigate]);
  if (!shown) return null;
  return createPortal(<PalettePanel />, document.body);
}

function PalettePanel() {
  const navigate = useNavigate();
  const articles = useArticles();
  const settings = useSettings();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);

  const commands = useMemo<PaletteCommand[]>(() => {
    const dark =
      settings.appearance === "dark" ||
      (settings.appearance === "system" &&
        matchMedia("(prefers-color-scheme: dark)").matches);
    const pageCommands = [...extra].flat();
    const defaults: PaletteCommand[] = [
      ...folders.map((folder, index) => ({
        id: `go-${folder.id}`,
        label: `Go to ${folder.title}`,
        icon: <ArrowRight size={15} />,
        keys: `G ${index + 1}`,
        run: () => navigate(folder.path),
      })),
      {
        id: "highlights",
        label: "Go to Highlights",
        icon: <Highlighter size={15} />,
        run: () => navigate("/highlights"),
      },
      {
        id: "shelf",
        label: "Go to Reading shelf",
        icon: <ListOrdered size={15} />,
        run: () => navigate("/shelf"),
      },
      {
        id: "reading",
        label: "Go to Reading time",
        icon: <Clock size={15} />,
        run: () => navigate("/reading"),
      },
      {
        id: "theme",
        label: dark ? "Light mode" : "Dark mode",
        icon: dark ? <Sun size={15} /> : <Moon size={15} />,
        run: () => updateSettings({ appearance: dark ? "light" : "dark" }),
      },
      {
        id: "settings",
        label: "Settings",
        icon: <SettingsIcon size={15} />,
        run: () => navigate("/settings"),
      },
    ];
    return [
      ...pageCommands,
      ...defaults.filter(
        ({ id }) => !pageCommands.some((command) => command.id === id),
      ),
    ];
  }, [navigate, settings.appearance]);

  const rows = useMemo<Row[]>(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) =>
      words.every((word) => text.toLowerCase().includes(word));
    const found = commands
      .filter((command) => matches(command.label))
      .map((command): Row => ({ kind: "command", command }));
    if (!words.length) return found;
    const reads = articles
      .filter((article) => matches(`${article.title} ${article.host}`))
      .slice(0, 12)
      .map((article): Row => ({ kind: "article", article }));
    // Words that name an article put it first; a command name is short.
    return [...reads, ...found];
  }, [query, commands, articles]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = (row: Row | undefined) => {
    if (!row) return;
    close();
    if (row.kind === "command") row.command.run();
    else navigate(`/read/${row.article.id}`, { state: { from: "/" } });
  };

  const firstArticle = rows.findIndex((row) => row.kind === "article");
  const firstCommand = rows.findIndex((row) => row.kind === "command");

  return (
    <div className="palette-layer" onPointerDown={close}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <input
          className="palette-field"
          autoFocus
          placeholder="Search articles, or type a command"
          aria-label="Search articles, or type a command"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={rows[active] ? `palette-${active}` : undefined}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((index) => Math.min(rows.length - 1, index + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((index) => Math.max(0, index - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              run(rows[active]);
            } else if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
          }}
        />
        <div
          className="palette-list"
          id="palette-list"
          role="listbox"
          ref={list}
        >
          {rows.length === 0 && (
            <p className="palette-empty">Nothing matches “{query}”.</p>
          )}
          {rows.map((row, index) => (
            <div key={row.kind === "command" ? row.command.id : row.article.id}>
              {index === firstArticle && (
                <p className="palette-group">Articles</p>
              )}
              {index === firstCommand && query.trim() !== "" && (
                <p className="palette-group">Commands</p>
              )}
              <div
                id={`palette-${index}`}
                role="option"
                aria-selected={index === active}
                data-index={index}
                className="palette-row"
                onPointerMove={() => setActive(index)}
                onClick={() => run(row)}
              >
                {row.kind === "command" ? (
                  <>
                    <span className="palette-icon">{row.command.icon}</span>
                    <span className="palette-label">{row.command.label}</span>
                    {row.command.keys && <kbd>{row.command.keys}</kbd>}
                  </>
                ) : (
                  <>
                    <span className="palette-icon">
                      {row.article.favicon ? (
                        <img src={row.article.favicon} alt="" />
                      ) : (
                        <FileText size={15} />
                      )}
                    </span>
                    <span className="palette-label">{row.article.title}</span>
                    <span className="palette-meta">{row.article.host}</span>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="palette-foot" aria-hidden>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
          <span>
            <kbd>esc</kbd> to close
          </span>
        </div>
      </div>
    </div>
  );
}
