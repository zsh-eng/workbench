import type { RightPanel, SidebarView, VaultNote } from "@/v2/app/types";
import type { PaletteCommandItem } from "@/v2/behaviors/palette";
import type { CommandPalettePlugin } from "@/v2/primitives/CommandPalette";
import type { V2IconName } from "@/v2/theme/icons";
import type { MedThemeMode } from "@/v2/theme/tokens";
import type { Vault } from "@/web/data/browse";

interface PalettePluginOptions {
  theme: MedThemeMode;
  toggleTheme: () => void;
  vaults: readonly Vault[];
  vaultNotes: readonly VaultNote[];
  openVaultNote: (vaultId: string, vaultName: string, path: string) => Promise<void>;
  /** A thread shows in the main column: its panels can open. */
  threadShown: boolean;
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
  return [
    {
      id: "core",
      title: "Commands",
      placeholder: "Search commands…",
      noun: "commands",
      items: () => [
        { id: "new-thread", group: "Go to", icon: "plus", title: "New thread", run: onNewThread },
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
        {
          id: "toggle-threads",
          group: "View",
          icon: "sidebar-left",
          title: leftSidebarOpen ? "Hide threads" : "Show threads",
          keywords: "sidebar",
          run: onToggleLeftSidebar,
        },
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
