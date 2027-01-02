import { desktop } from "../desktop";
import { appleWriteAtPoint, appleWriting, composingKey, mac } from "../design/platform";
import {
  AlignLeft,
  BookOpen,
  Braces,
  CalendarDays,
  ListTodo,
  ChevronsLeftRight,
  ChevronsDownUp,
  Columns2,
  Command,
  Copy,
  CornerDownRight,
  Download,
  FileDown,
  Ellipsis,
  FilePlus2,
  FileText,
  FolderInput,
  FolderOpen,
  History,
  Keyboard,
  Link2,
  List,
  Maximize,
  Moon,
  MessageCircle,
  PanelLeft,
  PanelRight,
  Pencil,
  Pin,
  Plus,
  Redo2,
  RefreshCw,
  Rows2,
  Search,
  Settings2,
  SquareArrowOutUpRight,
  TextCursorInput,
  Trash2,
  Undo2,
  WrapText,
  X,
  ScanSearch,
  SquareStack,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  FileSearch,
  Sun,
  PanelTop,
  Delete,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Settings } from "../vault/settings";

type Group = "Navigate" | "Files" | "Layout" | "Writing" | "Vault";
export type CommandDef = {
  id: string;
  name: string;
  group: Group;
  icon: LucideIcon;
  chord?: string;
  alternate?: string;
  alias?: string;
  needs?: "file" | "note";
};
function command(
  group: Group,
  id: string,
  name: string,
  icon: LucideIcon,
  chord?: string,
  alias?: string,
  needs?: CommandDef["needs"],
): CommandDef {
  return { id, name, icon, chord, alias, group, needs };
}
// iPad can advertise a Mac user agent in desktop browsing mode.
const desktopMac =
  typeof window !== "undefined" && window.damaiNative
    ? window.damaiNative.platform === "macos"
    : typeof navigator !== "undefined" &&
      /^Mac/.test(navigator.platform) &&
      !(navigator.maxTouchPoints > 1);
function splitCommand(id: string, name: string, icon: LucideIcon, alias: string) {
  const prefix = id === "pane.right" ? "Mod+" : "Mod+Shift+";
  const cmd = command("Layout", id, name, icon, prefix + "\\", alias);
  if (desktopMac) {
    cmd.alternate = cmd.chord;
    cmd.chord = prefix + "d";
  }
  return cmd;
}
export const commands = [
  command(
    "Navigate",
    "view.quickOpen",
    "Quick open",
    FileSearch,
    "Mod+o",
    "file switcher recent go to",
  ),
  command("Navigate", "view.more", "Pane actions", Ellipsis),
  {
    ...command("Navigate", "view.commands", "Commands", Command, "Mod+p", "action palette"),
    alternate: "Mod+k",
  },
  command("Navigate", "view.search", "Search vault", Search, "Mod+Shift+f", "find all text"),
  command(
    "Navigate",
    "view.outline",
    "Go to heading",
    List,
    "Mod+Alt+o",
    "symbols outline",
    "note",
  ),
  command(
    "Navigate",
    "view.today",
    "Open today’s note in this vault",
    CalendarDays,
    "Mod+Alt+d",
    "daily calendar",
  ),
  command(
    "Navigate",
    "view.journal",
    "Switch between Notes and Journal",
    MessageCircle,
    "Mod+Shift+j",
    "diary inbox chat",
  ),
  command("Navigate", "history.back", "Go back", Undo2, "Mod+["),
  command("Navigate", "history.forward", "Go forward", Redo2, "Mod+]"),
  command("Navigate", "tab.next", "Next tab", CornerDownRight, "Mod+Shift+]"),
  command("Navigate", "tab.prev", "Previous tab", CornerDownRight, "Mod+Shift+["),
  command("Navigate", "tab.reopen", "Reopen closed tab", SquareStack, "Mod+Shift+t"),
  command("Navigate", "view.pins", "Pinned notes", Pin, undefined, "favorites bookmarks"),
  command("Navigate", "view.tabs", "Open tabs", SquareStack, "Mod+Shift+p"),
  command("Files", "note.new", "New note", FilePlus2, "Mod+n", "create file"),
  command("Files", "note.rename", "Rename", Pencil, "F2", "change filename", "file"),
  command("Files", "note.move", "Move to folder", FolderOpen, undefined, "change path", "file"),
  command("Files", "note.pin", "Toggle pin", Pin, undefined, "favorite bookmark", "file"),
  command("Files", "note.duplicate", "Duplicate note", Copy, undefined, "copy", "note"),
  command("Files", "note.link", "Copy wiki link", Link2, "Mod+Alt+l", "copy reference", "file"),
  command("Files", "note.path", "Copy path", Copy, undefined, undefined, "file"),
  command("Files", "note.attach", "Add attachment", Plus, "Mod+Shift+a", "insert image", "note"),
  command("Files", "note.reveal", "Reveal in sidebar", FolderOpen, undefined, "show files", "file"),
  command(
    "Files",
    "note.history",
    "Version history",
    History,
    undefined,
    "time travel scrub edits timeline",
    "note",
  ),
  command(
    "Files",
    "note.recover",
    "Restore a previous version",
    History,
    undefined,
    "recovery local backups",
    "note",
  ),
  command("Files", "note.export", "Download file", FileDown, "Mod+Alt+s", "save as export", "file"),
  command(
    "Files",
    "note.trash",
    "Move to Trash",
    Trash2,
    undefined,
    "remove delete recycle",
    "file",
  ),
  command("Layout", "view.tabBar", "Toggle tab bar", PanelTop, undefined, "tabs show hide"),
  command(
    "Layout",
    "view.collapse",
    "Collapse folders",
    ChevronsDownUp,
    undefined,
    "explorer files",
  ),
  splitCommand("pane.right", "Split right", Columns2, "side by side vertical"),
  splitCommand("pane.down", "Split below", Rows2, "bottom horizontal"),
  command("Layout", "pane.zoom", "Toggle pane zoom", Maximize, "Mod+Shift+m", "maximise"),
  command(
    "Layout",
    "tab.duplicate",
    "Duplicate tab",
    SquareStack,
    undefined,
    "same note new tab second view",
    "file",
  ),
  command("Layout", "pane.close", "Close tab", X, desktop ? "Mod+Alt+w" : "Mod+w"),
  {
    ...command(
      "Layout",
      "pane.remove",
      "Close pane",
      Delete,
      desktop ? "Mod+w" : "Alt+w",
      "close group split",
    ),
    alternate: "Mod+Alt+x",
  },
  command(
    "Layout",
    "pane.balance",
    "Balance panes",
    ChevronsLeftRight,
    undefined,
    "equalize split",
  ),
  command("Layout", "focus.left", "Focus left pane", ArrowLeft, "Alt+h"),
  command("Layout", "focus.right", "Focus right pane", ArrowRight, "Alt+l"),
  command("Layout", "focus.up", "Focus pane above", ArrowUp, "Alt+k"),
  command("Layout", "focus.down", "Focus pane below", ArrowDown, "Alt+j"),
  command(
    "Layout",
    "view.sidebar",
    "Toggle primary sidebar",
    PanelLeft,
    "Mod+b",
    "toggle sidebar explorer files",
  ),
  command(
    "Layout",
    "view.inspector",
    "Toggle secondary sidebar",
    PanelRight,
    "Mod+Shift+b",
    "toggle note details inspector outline info backlinks",
  ),
  command(
    "Layout",
    "view.focus",
    "Focus mode",
    PanelTop,
    "Mod+Shift+.",
    "zen minimal distraction free",
  ),
  command("Layout", "view.theme", "Toggle light or dark", Moon, undefined, "colour theme"),
  command("Layout", "view.system", "Follow system theme", Sun),
  command(
    "Writing",
    "editor.task",
    "Toggle checkbox",
    ListTodo,
    "Mod+Shift+9",
    "task to-do list check off",
    "note",
  ),
  command("Writing", "editor.find", "Find in note", ScanSearch, "Mod+f", "search replace", "note"),
  command(
    "Writing",
    "editor.formatNote",
    "Format Markdown note",
    AlignLeft,
    "Alt+Shift+f",
    "oxfmt indent",
    "note",
  ),
  command(
    "Writing",
    "editor.formatCode",
    "Format code block",
    Braces,
    undefined,
    "oxfmt indent",
    "note",
  ),
  command("Writing", "editor.save", "Save changes", Download, "Mod+s", "write"),
  command(
    "Writing",
    "editor.live",
    "Toggle Markdown source",
    Braces,
    "Mod+e",
    "live preview format reading",
  ),
  command("Writing", "editor.vim", "Toggle Vim", Keyboard, undefined, "modal normal insert"),
  command("Writing", "editor.lines", "Toggle line numbers", AlignLeft),
  command("Writing", "editor.spell", "Toggle spell checking", TextCursorInput),
  command("Writing", "editor.wrap", "Toggle word wrap", WrapText),
  ...(appleWriteAtPoint() || appleWriting()
    ? [
        command(
          "Writing",
          "editor.native",
          appleWriteAtPoint() ? "Edit note" : "Focus writing",
          Pencil,
          appleWriteAtPoint() ? "Mod+Alt+e" : undefined,
          "iOS keyboard native editor focus writing",
          "note",
        ),
      ]
    : []),
  command("Writing", "editor.read", "Toggle reading mode", BookOpen, "Mod+Shift+r", "read only"),
  command("Vault", "file.open", "Open files", FileText, undefined, "import markdown"),
  command(
    "Vault",
    "vault.import",
    "Import folder",
    FolderInput,
    "Mod+Shift+o",
    "bring obsidian directory vault",
  ),
  command("Vault", "vault.export", "Export vault", Download, "Mod+Shift+e", "backup zip"),
  command("Vault", "vault.trash", "Open Trash", Trash2, undefined, "restore deleted files"),
  command("Vault", "vault.new", "New vault", FolderOpen),
  command("Vault", "vault.switch", "Switch vault", SquareArrowOutUpRight),
  command("Vault", "view.settings", "Settings", Settings2, "Mod+,", "preferences"),
  command(
    "Vault",
    "view.shortcuts",
    "Keyboard shortcuts",
    Keyboard,
    undefined,
    "change bindings hotkeys remap",
  ),
  command("Vault", "view.sync", "Sync and agents", RefreshCw, undefined, "CLI hub"),
];
export const registry = new Map(commands.map((c) => [c.id, c]));
const punctuation: Record<string, string> = {
  Backslash: "\\",
  Slash: "/",
  Period: ".",
  Comma: ",",
  BracketLeft: "[",
  BracketRight: "]",
  Equal: "=",
  Minus: "-",
  Semicolon: ";",
  Quote: "'",
  Backquote: "§",
  Space: "Space",
};
export function chordOf(e: KeyboardEvent) {
  if (composingKey(e) || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return "";
  const key =
    punctuation[e.code] ??
    (/^Key[A-Z]$/.test(e.code)
      ? e.code.at(-1)!.toLowerCase()
      : /^Digit\d$/.test(e.code)
        ? e.code.at(-1)!
        : e.key.length === 1
          ? e.key.toLowerCase()
          : e.key);
  return [
    mac ? e.metaKey && "Mod" : e.ctrlKey && "Mod",
    mac ? e.ctrlKey && "Ctrl" : e.metaKey && "Meta",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    key,
  ]
    .filter(Boolean)
    .join("+");
}
export function validateChord(chord: string) {
  return (
    !chord ||
    /^(?:(?:Mod|Ctrl|Meta|Alt)\+)(?:(?:Alt|Shift|Ctrl)\+)*(?:[a-z0-9]|Arrow(?:Up|Down|Left|Right)|Backspace|Enter|Space|Tab|F\d{1,2}|[.[\]\\,;/'=-])$/.test(
      chord,
    ) ||
    /^F\d{1,2}$/.test(chord)
  );
}
// A saved shortcut can predate a new default or come from a different OS.
// Prefer it in the dispatcher, palette, Settings and native menus alike.
function assigned({ keymap }: Settings, chord: string) {
  if (keymap) {
    for (const id of Object.keys(keymap)) {
      if (keymap[id] === chord && registry.has(id)) return id;
    }
  }
}
export function binding(settings: Settings, id: string) {
  const custom = settings.keymap?.[id];
  if (custom !== undefined) return custom;
  const cmd = registry.get(id);
  if (cmd?.chord && !assigned(settings, cmd.chord)) return cmd.chord;
  if (cmd?.alternate && !assigned(settings, cmd.alternate)) return cmd.alternate;
}
export function matchChord(settings: Settings, chord: string) {
  if (!chord) return;
  return (
    assigned(settings, chord) ??
    commands.find(
      (c) => settings.keymap?.[c.id] === undefined && (c.chord === chord || c.alternate === chord),
    )?.id
  );
}
export function rebind(settings: Settings, id: string, chord?: string) {
  if (!registry.has(id) || (chord !== undefined && !validateChord(chord)))
    throw Error("Use a modifier key or a function key.");
  const keymap = { ...settings.keymap };
  // Reset only this action. Its former default might now belong to another.
  if (chord === undefined) {
    delete keymap[id];
    return keymap;
  }
  const prior = matchChord(settings, chord);
  // Taking one of a split's two defaults leaves the other one available.
  if (prior && prior !== id && (!registry.get(prior)?.alternate || keymap[prior] !== undefined))
    keymap[prior] = "";
  if (chord === registry.get(id)?.chord) delete keymap[id];
  else keymap[id] = chord;
  return keymap;
}
// Prefer contiguous words, then short ordered subsequences. Stable ties keep
// muscle memory intact as the query goes from a prefix to a full word.
export function commandHits(query: string, options: CommandDef[]) {
  const q = query.trim().toLowerCase();
  if (!q) return options;
  return options
    .map((item) => {
      const name = item.name.toLowerCase(),
        candidate = name + " " + item.group.toLowerCase() + " " + (item.alias ?? "").toLowerCase();
      let score = 0;
      for (const token of q.split(/\s+/)) {
        let i = candidate.indexOf(token);
        if (i >= 0) {
          score += i === 0 ? 130 : i < name.length ? 95 - i : 50;
          continue;
        }
        let run = 0;
        for (const letter of token) {
          i = candidate.indexOf(letter, run);
          if (i < 0) return { item, score: -Infinity };
          score += i === 0 || candidate[i - 1] === " " ? 10 : 0;
          score -= Math.min(6, i - run);
          run = i + 1;
        }
      }
      return { item, score };
    })
    .filter((r) => Number.isFinite(r.score))
    .sort((a, b) => b.score - a.score)
    .map((r) => r.item);
}

// Keep native and web pane menus in the same order. Build the rows only
// when their small set of inputs changes, never on every keystroke.
export function paneActions(kind: "note" | "asset" | undefined, reading: boolean, pinned: boolean) {
  const groups = kind
    ? [
        kind === "note"
          ? [
              ...(!reading && registry.has("editor.native") ? ["editor.native"] : []),
              "editor.find",
              "note.history",
              "editor.read",
            ]
          : [],
        [
          "note.pin",
          "note.rename",
          "note.move",
          ...(kind === "note" && !reading ? ["note.attach"] : []),
          "note.link",
          "note.export",
        ],
        ["view.tabs", "view.commands", "pane.close"],
        ["note.trash"],
      ]
    : [
        ["note.new", "vault.import"],
        ["view.commands", "view.settings"],
      ];
  return groups
    .filter((group) => group.length)
    .map((group) =>
      group.map((id) => ({
        id,
        title:
          id === "note.pin"
            ? pinned
              ? "Unpin"
              : "Pin"
            : id === "editor.read"
              ? reading
                ? "Edit note"
                : "Read only"
              : registry.get(id)!.name,
      })),
    );
}
