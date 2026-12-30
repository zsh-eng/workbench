import { threadTitle } from "@/shared/threads";
import type { DraftPage } from "@/v2/behaviors/main-mode";
import type { ThreadDrafts } from "@/v2/app/thread-drafts";
import type { ThreadHistory } from "@/v2/app/use-thread-history";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { newThreadKeys, isInstalledApp } from "@/web/data/title-bar";
import { shortcutSearchText } from "@/web/data/keys";
import type { RightPanel, SidebarView, VaultNote } from "@/v2/app/types";
import type { PaletteCommandItem } from "@/v2/behaviors/palette";
import type { CommandPalettePlugin } from "@/v2/primitives/CommandPalette";
import type { V2IconName } from "@/v2/theme/icons";
import type { MedThemeMode } from "@/v2/theme/tokens";
import type { Vault } from "@/web/data/browse";

type Command = PaletteCommandItem<V2IconName>;

function indexShortcut(item: Command): Command {
  if (!item.shortcut) return item;
  return {
    ...item,
    keywords: [item.keywords, item.group, shortcutSearchText(item.shortcut)].join(" "),
  };
}

interface PalettePluginOptions {
  theme: MedThemeMode;
  toggleTheme: () => void;
  vaults: readonly Vault[];
  vaultNotes: readonly VaultNote[];
  openVaultNote: (vaultId: string, vaultName: string, path: string) => Promise<void>;
  /** A thread shows in the main column: its panels can open. */
  threadShown: boolean;
  draftShown: boolean;
  rightExpanded: boolean;
  rightSidebarOpen: boolean;
  togglePanel?: () => void;
  toggleExpansion?: () => void;
  history: ThreadHistory;
  drafts: ThreadDrafts;
  threads: readonly SidebarItem[];
  onResumeDraft: (page: DraftPage) => void;
  onSelectThread: (id: string) => void;
  leftSidebarOpen: boolean;
  onToggleLeftSidebar: () => void;
  onShowSidebarView: (view: SidebarView) => void;
  onShowPanel: (panel: RightPanel) => void;
  onOpenSources: () => void;
  classicPath?: string;
  onOpenArchived: () => void;
  onNewThread: () => void;
  onRestart: () => void;
  customRootItems?: readonly PaletteCommandItem<V2IconName>[];
  customPlugins?: readonly CommandPalettePlugin[];
}

/** The folder of a note in its vault: "Agents/Reviews" of "Agents/Reviews/Lock.md". */
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");

/**
 * The ⌘K palette's lists: the commands (the root), Obsidian notes, and any
 * user-defined `*.palette.yaml` scopes. A command is in the list only if it
 * works in this window.
 */
export function createPalettePlugins({
  theme,
  toggleTheme,
  vaults,
  vaultNotes,
  openVaultNote,
  threadShown,
  draftShown,
  rightExpanded,
  rightSidebarOpen,
  togglePanel,
  toggleExpansion,
  history,
  drafts,
  threads,
  onResumeDraft,
  onSelectThread,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onShowSidebarView,
  onShowPanel,
  onOpenSources,
  classicPath = "/",
  onOpenArchived,
  onNewThread,
  onRestart,
  customRootItems = [],
  customPlugins = [],
}: PalettePluginOptions): readonly CommandPalettePlugin[] {
  const manyVaults = vaults.length > 1;
  // The palette and the shortcut guide draw the very same commands. Descriptions
  // of local editing keys in the guide have no action, especially Send and Start.
  const go: Command[] = [
    {
      id: "new-thread",
      icon: "plus",
      title: "New thread",
      shortcut: newThreadKeys(),
      run: onNewThread,
    },
    {
      id: "switch-thread",
      icon: "thread",
      title: "Switch thread",
      keywords: "resume draft recent",
      opens: "threads",
      shortcut: isInstalledApp() ? "Ctrl+Tab" : undefined,
    },
    {
      id: "guide",
      icon: "command",
      title: "Keyboard shortcuts",
      keywords: "keybindings help kbd",
      shortcut: "?",
      opens: "shortcuts",
    },
  ];
  if (history.canGoBack)
    go.push({
      id: "back",
      icon: "arrow-left",
      title: "Go back",
      shortcut: "Mod+[",
      run: history.goBack,
    });
  if (history.canGoForward)
    go.push({
      id: "forward",
      icon: "arrow-right",
      title: "Go forward",
      shortcut: "Mod+]",
      run: history.goForward,
    });
  const view: Command[] = [
    {
      id: "toggle-threads",
      icon: "sidebar-left",
      title: leftSidebarOpen ? "Hide threads" : "Show threads",
      keywords: "sidebar",
      shortcut: "Mod+B",
      run: onToggleLeftSidebar,
    },
  ];
  if (togglePanel)
    view.push({
      id: "toggle-panel",
      icon: "sidebar-right",
      title: rightSidebarOpen ? "Hide right panel" : "Show right panel",
      shortcut: "Mod+Shift+B",
      run: togglePanel,
    });
  if (toggleExpansion)
    view.push({
      id: "expand-panel",
      icon: rightExpanded ? "restore" : "expand",
      title: rightExpanded ? "Restore the thread" : "Expand panel",
      shortcut: "Mod+E",
      run: toggleExpansion,
    });
  const shortcuts = (): Command[] => {
    const local: Command[] = [];
    const help = (group: string, title: string, shortcut: string) =>
      local.push({ id: "help:" + title, group, title, shortcut, reference: true });
    if (draftShown) {
      help("New thread", "Start thread", "Mod+Enter");
      help("New thread", "Leave draft", "Escape");
    }
    if (threadShown && !rightExpanded) {
      help("Thread", "Find in thread", "Mod+F");
      help("Thread", "Send message", "Enter");
      help("Thread", "Choose a mention", "@");
    }
    help("Thread list", "Move between threads", "Up Down");
    help("Thread list", "Filter threads", "/");
    help("Thread list", "Thread actions", "Shift+F10");
    help("Thread list", "Pin or unpin", "P");
    help("Commands", "Open selected list", "Tab");
    help("Commands", "Go back with empty search", "Backspace");
    help("Commands", "Close palette", "Escape");
    return [
      {
        id: "commands",
        group: "Window",
        title: "Command palette",
        icon: "command" as const,
        shortcut: "Mod+K",
        opens: "core",
      },
      ...go
        .filter((item) => item.shortcut && item.id !== "guide")
        .map((item) => ({ ...item, group: "Window" })),
      ...view.map((item) => ({ ...item, group: "Window" })),
      ...local,
    ].map(indexShortcut);
  };

  const switcher = (): Command[] => [
    ...drafts.all().map((draft) => ({
      id: draft.page,
      group: "Drafts",
      icon: "note" as const,
      title: threadTitle(draft.prompt.trimStart().slice(0, 128)),
      aside: "Draft",
      run: () => onResumeDraft(draft.page),
    })),
    ...threads
      .filter((t) => !t.archived)
      .map((t) => ({
        id: "thread:" + t.id,
        group: "Threads",
        icon: "thread" as const,
        title: t.title,
        aside: t.branch || t.repoName,
        keywords: t.repoName,
        run: () => onSelectThread(t.id),
      })),
  ];

  return [
    {
      id: "core",
      title: "Commands",
      placeholder: "Search commands…",
      noun: "commands",
      matches: switcher,
      items: () => [
        ...go.map((item) => indexShortcut({ ...item, group: "Go to" })),
        ...(vaults.length > 0
          ? [
              {
                id: "notes",
                group: "Go to",
                icon: "note" as const,
                title: "Open note",
                keywords: "obsidian vault",
                opens: "obsidian",
              },
            ]
          : []),
        {
          id: "notifications",
          group: "Go to",
          icon: "bell",
          title: "Notifications",
          run: () => onShowSidebarView("notifications"),
        },
        {
          id: "archived",
          group: "Go to",
          icon: "history",
          title: "Open archived thread",
          run: onOpenArchived,
        },
        {
          id: "sources",
          group: "Go to",
          icon: "repo",
          title: "Sources",
          keywords: "add repositories vaults folders",
          run: onOpenSources,
        },
        {
          id: "classic",
          group: "Go to",
          icon: "repo",
          title: "Open workspace in Classic",
          keywords: "git branches vault editor media diffs",
          run: () => {
            window.open(classicPath + "?view=classic", "_blank", "noopener");
          },
        },
        // The panels belong to a thread: with a note or no thread, they do not list.
        ...(threadShown
          ? ([
              {
                id: "show-review",
                group: "View",
                icon: "review",
                title: "Show Review",
                run: () => onShowPanel("review"),
              },
              {
                id: "show-changes",
                group: "View",
                icon: "changes",
                title: "Show Changes",
                keywords: "working diff uncommitted",
                run: () => onShowPanel("changes"),
              },
              {
                id: "show-notes",
                group: "View",
                icon: "files",
                title: "Show Notes",
                keywords: "comments",
                run: () => onShowPanel("notes"),
              },
              {
                id: "show-inspector",
                group: "View",
                icon: "inspector",
                title: "Show thread details",
                keywords: "inspector agent spend context",
                run: () => onShowPanel("inspector"),
              },
            ] as const)
          : []),
        ...view.map((item) => indexShortcut({ ...item, group: "View" })),
        ...customRootItems,
        {
          id: "theme",
          group: "Settings",
          icon: theme === "dark" ? "sun" : "moon",
          title: theme === "dark" ? "Use Med Light" : "Use Med Dark",
          keywords: "theme appearance color switch",
          run: toggleTheme,
        },
        {
          id: "restart",
          group: "Settings",
          icon: "refresh",
          title: "Restart Med",
          keywords: "daemon host service",
          run: onRestart,
        },
        {
          id: "design",
          group: "Settings",
          icon: "external",
          title: "Open design workbench",
          keywords: "elements flows tokens",
          run: () => {
            window.location.href = "/design";
          },
        },
      ],
    },
    {
      id: "threads",
      title: "Threads and drafts",
      placeholder: "Find a thread or draft…",
      noun: "threads or drafts",
      items: switcher,
    },
    {
      id: "shortcuts",
      title: "Keyboard shortcuts",
      placeholder: "Search actions or keys…",
      noun: "shortcuts",
      items: shortcuts,
    },
    {
      id: "obsidian",
      title: "Notes",
      placeholder: "Find a note…",
      noun: "notes",
      items: () =>
        vaultNotes.map((note) => {
          const folder = folderOf(note.path);
          return {
            id: `note:${note.vaultId}:${note.path}`,
            icon: "note" as const,
            title: note.title,
            aside: manyVaults ? [note.vaultName, folder].filter(Boolean).join(" · ") : folder,
            keywords: note.path,
            run: () => {
              void openVaultNote(note.vaultId, note.vaultName, note.path);
            },
          };
        }),
    },
    ...customPlugins,
  ];
}
