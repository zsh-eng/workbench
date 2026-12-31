import { memo, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CornerDownLeft,
  X,
  FileUp,
  Folder,
  FolderInput,
  FolderPlus,
  Keyboard,
  Monitor,
  Moon,
  Pencil,
  Search,
  Settings2,
  SquarePen,
  Star,
  Sun,
} from "lucide-react";
import { SidebarLeft, SidebarRight } from "@workbench/workspace-icons";
import { sidebarCommands, sidebarKeys } from "./sidebars";
import { Modal } from "./ui";
import { Cover } from "./Cover";
import { labelFor, sortFolders } from "./model";
import { views } from "./Navigation";
import { folderPath } from "./context";
import { route, routeTo, useIndex, usePapers } from "./context";

const mod = /Mac|iPad|iPhone/.test(navigator.platform) ? "⌘" : "Ctrl";

export function Shortcuts({ close }: { close: () => void }) {
  const group = (name: string, items: string[][]) => (
    <section>
      <h3>{name}</h3>
      {items.map(([text, key]) => (
        <div key={text}>
          <span>{text}</span>
          <kbd>{key}</kbd>
        </div>
      ))}
    </section>
  );
  return (
    <Modal close={close} title="Keyboard shortcuts" className="shortcuts">
      {group("Library", [
        ["Toggle primary sidebar", sidebarKeys.primary],
        ["Search the current view", mod + " K   /"],
        ["New standalone note", "⇧ N"],
        ["Move through results", "↑ ↓ ← →"],
        ["Open a result", "Enter"],
        ["Undo an archive", mod + " Z"],
      ])}
      {group("Reading", [
        ["Switch papers", mod + " K"],
        ["Find in this paper", mod + " F"],
        ["Next or previous match", "Enter   ⇧ Enter"],
        ["Jump to a section or page", "O"],
        ["Go to PDF page", "G"],
        ["Zoom in or out", mod + " +   " + mod + " −"],
        ["Reset zoom", mod + " 0"],
        ["Undo annotation removal", mod + " Z"],
        ["Toggle page navigator", sidebarKeys.primary],
        ["Toggle secondary sidebar", sidebarKeys.secondary],
        ["Show or hide notes", "N"],
        ["New note for this paper", "⇧ N"],
        ["Save a note or comment", mod + " Enter"],
      ])}
      {group("Writing", [
        ["Insert a block", "/"],
        ["Link a paper or note", "[["],
        ["Preview or edit", mod + " E"],
        ["Focus on writing", mod + " ⇧ Enter"],
        ["Save without closing", mod + " S"],
        ["Save and close", mod + " Enter"],
      ])}
      {group("Anywhere", [
        ["Commands and folders", mod + " ⇧ P"],
        ["Go to Library", mod + " ⇧ L"],
        ["Choose files to add", mod + " O"],
        ["Show shortcuts", "?"],
        ["Dismiss", "Esc"],
      ])}
    </Modal>
  );
}

export function SwitchPaper({ close }: { close: () => void }) {
  const { data } = usePapers();
  const ix = useIndex();
  const [query, type] = useState("");
  const view = route(location.hash);
  const current = view.page === "paper" ? view.id : undefined;
  const list = useMemo(() => {
    const date = (id: string) =>
      Math.max(data.visits.get(id) ?? 0, ix.positions.get(id)?.updatedAt ?? 0);
    const words = query.trim().toLocaleLowerCase().split(/\s+/);
    return data.papers
      .filter((p) => {
        if (p.id === current || (p.archived && !query.trim())) return false;
        const label = [p.title, p.coverTitle, p.shortTitle, ...p.authors, p.year, p.doi, ...p.tags]
          .join(" ")
          .toLocaleLowerCase();
        return words.every((word) => label.includes(word));
      })
      .sort((a, b) => date(b.id) - date(a.id) || b.createdAt - a.createdAt)
      .slice(0, 40);
  }, [data, ix, current, query]);
  return (
    <Picker
      close={close}
      title={current ? "Switch paper" : "Quick open"}
      kind="papers"
      label="Switch to paper"
      placeholder="Title, author, year or tag"
      query={query}
      type={type}
      list={list.map((p) => ({
        key: p.id,
        href: routeTo(p.id),
        title: p.title,
        icon: <Cover paper={p} small />,
        detail: (p.archived ? "Archive · " : "") + labelFor(p),
      }))}
      empty={query ? "No papers match your search." : "No other papers in your library."}
    />
  );
}
type Option = {
  key: string;
  title: string;
  icon?: ReactNode;
  preview?: ReactNode;
  hint?: string;
  detail?: string;
  depth?: number;
} & ({ href: string } | { choose: () => void });

// Keyboard repeats update only the rows leaving and entering the selection.
const PickerOption = memo(function PickerOption({
  option,
  id,
  selected,
}: {
  option: Option;
  id: string;
  selected: boolean;
}) {
  const props = {
    role: "option",
    "aria-selected": selected,
    tabIndex: -1,
    id,
    title: option.title,
    // Hover is visual. Crossing the list to reach the footer must
    // never retarget the keyboard selection or steal input focus.
    onMouseDown: (e: React.MouseEvent) => {
      if (e.button === 0) e.preventDefault();
    },
  };
  const text = (
    <>
      {option.icon}
      <span
        style={option.depth ? { marginInlineStart: Math.min(option.depth, 4) * 14 } : undefined}
      >
        {option.preview ?? <span className="quick-label">{option.title}</span>}
        {option.detail && <small>{option.detail}</small>}
      </span>
      {option.hint && <kbd>{option.hint.replace(/([⌘⇧]) /g, "$1")}</kbd>}
    </>
  );
  return "href" in option ? (
    <a href={option.href} {...props}>
      {text}
    </a>
  ) : (
    <button onClick={option.choose} {...props}>
      {text}
    </button>
  );
});

export function Picker<T extends string>({
  kind,
  close,
  title,
  label,
  placeholder,
  query,
  type,
  list,
  empty,
  message,
  filters,
  more,
}: {
  kind: "papers" | "commands" | "sections" | "highlights";
  close: () => void;
  title: string;
  label: string;
  placeholder: string;
  query: string;
  type: (q: string) => void;
  list: Option[];
  empty: ReactNode;
  message?: string;
  filters?: {
    label: string;
    choices: readonly T[];
    current: T;
    change: (name: T) => void;
    total: number;
  };
  more?: () => void;
}) {
  const [index, select] = useState(0);
  const row = Math.min(list.length - 1, index);
  const options = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const active = () => options.current?.querySelector<HTMLElement>('[aria-selected="true"]');
  useLayoutEffect(() => {
    if (row <= 0 && options.current) options.current.scrollTop = 0;
    else active()?.scrollIntoView({ block: "nearest" });
  }, [row, query]);
  const run = () => {
    // A wheel gesture can move the active option outside the visible list.
    // Bring it back into view before performing an otherwise invisible action.
    const item = active();
    const box = options.current;
    if (!item || !box) return;
    // Tolerate fractional scroll positions and results taller than the viewport.
    const clipped = Math.min(item.offsetHeight, Math.max(0, box.clientHeight - 12));
    const visible =
      Math.min(item.offsetTop + item.offsetHeight, box.scrollTop + box.clientHeight) -
      Math.max(item.offsetTop, box.scrollTop);
    if (visible + 1 < clipped) {
      item.scrollIntoView({ block: "nearest" });
      input.current?.focus({ preventScroll: true });
      return;
    }
    item.click();
  };
  const action = { commands: "Run", sections: "Jump", highlights: "Insert", papers: "Open" }[kind];
  return (
    <Modal title={title} className={"quick quick-" + kind} close={close} header={false}>
      <div className="quick-field">
        <Search aria-hidden="true" />
        <input
          data-focus
          ref={input}
          value={query}
          type="text"
          aria-label={label}
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          autoComplete="off"
          aria-autocomplete="list"
          autoCapitalize="off"
          spellCheck={false}
          aria-activedescendant={row >= 0 ? id + "-" + row : undefined}
          placeholder={placeholder}
          onChange={(e) => {
            type(e.target.value);
            select(0);
          }}
          onKeyDown={(e) => {
            if (!list.length || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (!e.repeat) run();
              return;
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              select((row + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length);
            }
            if (e.key === "PageDown" || e.key === "PageUp") {
              e.preventDefault();
              const size = Math.max(
                1,
                Math.floor((options.current?.clientHeight ?? 0) / (active()?.offsetHeight || 1)) -
                  1,
              );
              select(
                e.key === "PageDown"
                  ? Math.min(list.length - 1, row + size)
                  : Math.max(0, row - size),
              );
            }
          }}
        />
        <button type="button" className="quick-close" aria-label="Close" onClick={close}>
          <kbd aria-hidden="true">esc</kbd>
          <X aria-hidden="true" />
        </button>
      </div>
      {filters && (
        <div className="picked-filters">
          {!!filters.choices.length && (
            <div className="segmented" role="group" aria-label={filters.label}>
              {filters.choices.map((name) => (
                <button
                  key={name}
                  aria-pressed={name === filters.current}
                  onClick={() => {
                    filters.change(name);
                    select(0);
                    if (options.current) options.current.scrollTop = 0;
                    input.current?.focus({ preventScroll: true });
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          <small role="status">
            {filters.total.toLocaleString()} {filters.total === 1 ? "result" : "results"}
          </small>
        </div>
      )}
      <div className="quick-results">
        <div
          ref={options}
          className="quick-options"
          id={id}
          role="listbox"
          aria-label={title}
          onScroll={
            more &&
            (({ currentTarget: el }) => {
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 145) more();
            })
          }
        >
          {list.map((option, i) => (
            <PickerOption key={option.key} id={id + "-" + i} option={option} selected={row === i} />
          ))}
        </div>
        {!list.length && <p role="status">{empty}</p>}
      </div>
      {message && <p role="alert">{message}</p>}
      <footer className="quick-footer">
        <span>{title}</span>
        <span aria-hidden="true">
          <kbd>↑</kbd>
          <kbd>↓</kbd> Navigate
        </span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={run}
          disabled={row < 0}
        >
          {action}
          <kbd>
            <CornerDownLeft aria-hidden="true" />
          </kbd>
        </button>
      </footer>
    </Modal>
  );
}

export function Commands({ close }: { close: () => void }) {
  const { data, show, changeTheme, theme, library, run } = usePapers();
  const [query, type] = useState("");
  const view = route(location.hash);
  const paper = view.page === "paper" ? data.papers.find((p) => p.id === view.id) : undefined;
  const list: Option[] = [];
  function action(title: string, icon: ReactNode, choose: () => void, hint?: string) {
    list.push({ key: title, title, icon, choose, hint });
  }
  if (data.papers.length > (paper ? 1 : 0))
    action(
      paper ? "Switch paper" : "Open a paper",
      <BookOpen />,
      () => show({ type: "switch" }),
      paper ? mod + " K" : undefined,
    );
  if (paper) {
    action("Edit paper details", <Pencil />, () => show({ type: "paper", paper }));
    action("Organize in folders", <FolderInput />, () => show({ type: "members", paper }));
    action(paper.starred ? "Remove star" : "Star paper", <Star />, () => {
      close();
      void run(
        library.patch("papers", paper.id, { starred: !paper.starred }),
        paper.starred ? "Star removed" : "Added to Starred",
      );
    });
  }
  const { primary, secondary } = sidebarCommands();
  if (primary)
    action(
      "Toggle primary sidebar",
      <SidebarLeft />,
      () => {
        close();
        primary();
      },
      sidebarKeys.primary,
    );
  if (secondary)
    action(
      "Toggle secondary sidebar",
      <SidebarRight />,
      () => {
        close();
        secondary();
      },
      sidebarKeys.secondary,
    );
  if (!paper) action("New note", <SquarePen />, () => show({ type: "write" }), "⇧ N");
  action("Add files", <FileUp />, () => show({ type: "add" }), mod + " O");
  action("New folder", <FolderPlus />, () =>
    show({
      type: "folder",
      parent:
        view.page === "folder" && data.folders.some((f) => f.id === view.id) ? view.id : undefined,
    }),
  );
  for (const [key, title, Icon] of views)
    if (key !== view.page)
      list.push({
        key,
        title: "Go to " + title,
        icon: <Icon />,
        href: "#/" + key,
        hint: key === "library" ? mod + " ⇧ L" : undefined,
      });
  action("Library settings", <Settings2 />, () => show({ type: "settings" }));
  action("Keyboard shortcuts", <Keyboard />, () => show({ type: "keys" }), "?");
  for (const [value, label, Icon] of [
    ["system", "Use system theme", Monitor],
    ["light", "Use light theme", Sun],
    ["dark", "Use dark theme", Moon],
  ] as const) {
    if (value !== theme)
      action(label, <Icon />, () => {
        changeTheme(value);
        close();
      });
  }
  const path: string[] = [];
  for (const { item, depth } of sortFolders(data.folders)) {
    path.length = depth;
    path.push(item.name);
    if (view.page === "folder" && view.id === item.id) continue;
    list.push({
      key: "folder:" + item.id,
      title: item.name,
      icon: <Folder />,
      detail: ["Folders", ...path.slice(0, -1)].join(" / "),
      href: folderPath(item.id),
    });
  }
  const words = query.trim().toLocaleLowerCase().split(/\s+/);
  const matches = list.filter((option) => {
    const label = [option.title, option.detail].join(" ").toLocaleLowerCase();
    return words.every((word) => label.includes(word));
  });
  return (
    <Picker
      close={close}
      title="Commands"
      kind="commands"
      label="Find a command or folder"
      placeholder="Find a command or folder"
      query={query}
      type={type}
      list={matches}
      empty="No matching commands or folders."
    />
  );
}
