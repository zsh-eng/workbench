import {
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  Clipboard,
  CodeXml,
  Columns2,
  Command,
  Contrast,
  Copy,
  FileInput,
  FilePlus2,
  Files,
  Focus,
  Folder,
  FolderArchive,
  FolderInput,
  FolderPlus,
  Info,
  ListOrdered,
  ListTree,
  PanelBottom,
  PanelRight,
  PanelRightClose,
  Paperclip,
  RotateCcwSquare,
  Save,
  Settings,
  SlidersHorizontal,
  SpellCheck,
  SquarePen,
  SunMoon,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Material, type MaterialName } from "./Material";
import { android } from "./platform";

const materialActions: Partial<Record<string, MaterialName>> = {
  "view.quickOpen": "document_search",
  "view.more": "more_vert",
  "view.commands": "bolt",
  "view.search": "search",
  "view.outline": "toc",
  "view.today": "today",
  "history.back": "arrow_back",
  "history.forward": "arrow_forward",
  "tab.next": "keyboard_tab",
  "tab.prev": "keyboard_tab_rtl",
  "tab.reopen": "tab_recent",
  "tab.duplicate": "file_copy",
  "view.tabs": "tabs",
  "view.pins": "push_pin",
  "view.collapse": "collapse_all",
  "view.tabBar": "tabs",

  "note.new": "note_add",
  "note.rename": "edit",
  "note.pin": "push_pin",
  "note.duplicate": "file_copy",
  "note.link": "link",
  "note.path": "content_paste",
  "note.attach": "attach_file",
  "note.reveal": "folder_open",
  "note.history": "history",
  "note.export": "download",
  "note.trash": "delete",

  "pane.right": "splitscreen_right",
  "pane.down": "splitscreen_bottom",
  "pane.zoom": "fullscreen",
  "pane.close": "tab_close",
  "pane.remove": "select_window_off",
  "pane.balance": "view_column_2",
  "focus.left": "arrow_back",
  "focus.right": "arrow_forward",
  "focus.up": "arrow_upward",
  "focus.down": "arrow_downward",
  "view.sidebar": "menu",
  "view.inspector": "info",
  "view.focus": "center_focus_strong",
  "view.theme": "contrast",
  "view.system": "brightness_auto",

  "editor.find": "find_in_page",
  "editor.save": "save",
  "editor.live": "code",
  "editor.vim": "keyboard",
  "editor.lines": "format_list_numbered",
  "editor.spell": "spellcheck",
  "editor.wrap": "wrap_text",
  "editor.read": "menu_book",

  "file.open": "file_open",
  "vault.import": "folder_open",
  "vault.export": "folder_zip",
  "vault.trash": "delete",
  "vault.new": "create_new_folder",
  "vault.switch": "folder",
  "view.settings": "settings",
  "view.shortcuts": "keyboard",
  "view.sync": "sync",

  name: "edit",
  import: "file_open",
  folder: "folder_open",
};

// Use the command's own icon unless the phone presents a more specific action.
const appleActions: Partial<Record<string, LucideIcon>> = {
  "view.commands": Zap,
  "view.outline": ListTree,
  "history.back": ArrowLeft,
  "history.forward": ArrowRight,
  "tab.next": ArrowRightToLine,
  "tab.prev": ArrowLeftToLine,
  "tab.reopen": RotateCcwSquare,
  "tab.duplicate": Copy,
  "view.tabs": Copy,
  "note.new": SquarePen,
  "note.duplicate": Files,
  "note.path": Clipboard,
  "note.attach": Paperclip,
  "pane.right": PanelRight,
  "pane.down": PanelBottom,
  "pane.remove": PanelRightClose,
  "pane.balance": Columns2,
  "view.inspector": Info,
  "view.focus": Focus,
  "view.theme": Contrast,
  "view.system": SunMoon,
  "editor.save": Save,
  "editor.live": CodeXml,
  "editor.lines": ListOrdered,
  "editor.spell": SpellCheck,
  "vault.export": FolderArchive,
  "vault.new": FolderPlus,
  "vault.switch": Folder,
  "view.settings": Settings,
  import: FileInput,
  folder: FolderInput,
};

export function ActionIcon({ id, icon = Command }: { id: string; icon?: LucideIcon }) {
  // Vault rows use their profile ID. Both context menus use "new".
  const action =
    icon === SlidersHorizontal
      ? "vault.switch"
      : id === "new"
        ? icon === FilePlus2
          ? "note.new"
          : "vault.new"
        : id;
  const glyph = materialActions[action];
  if (android && glyph) return <Material name={glyph} />;
  const Symbol = appleActions[action] ?? icon;
  return <Symbol size={20} strokeWidth={1.85} aria-hidden />;
}
