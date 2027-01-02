import { desktopLogos } from "@/v2/primitives/sidebar/ExternalWriter";
import { desktopAppNames, isDesktopAgy } from "@/shared/found-sessions";
import type { SessionEntry } from "@/shared/found-sessions";
import { findSessions } from "@/web/data/found-threads";
import { relativeTime } from "@/v2/behaviors/turn-work";
import { isMarkdownPath } from "@/shared/local-file";
import type { DraftPage } from "@/v2/behaviors/main-mode";
import { draftTitle, type ThreadDrafts } from "@/v2/app/thread-drafts";
import type { ThreadHistory } from "@/v2/app/use-thread-history";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { viewSettings } from "@/web/data/view-settings";
import { newThreadKeys, isInstalledApp } from "@/web/data/title-bar";
import { ariaKeys, spokenKeys, chordKeys, keyLabel } from "@/v2/theme/keys";
import type { RightPanel, SidebarView, VaultNote } from "@/v2/app/types";
import type { PaletteCommandItem } from "@/v2/behaviors/palette";
import type { CommandPalettePlugin } from "@/v2/primitives/CommandPalette";
import type { V2IconName } from "@/v2/theme/icons";
import { themes, type ThemeChoice } from "@/v2/app/use-theme-mode";
import type { Vault } from "@/web/data/browse";

type Command = PaletteCommandItem<V2IconName>;

function shortcutTerms(chord: string) {
  const spoken = spokenKeys(chord);
  const symbols = chordKeys(chord)
    .map((key) => keyLabel(key))
    .join("");
  return [
    chord,
    ariaKeys(chord),
    symbols,
    spoken,
    spoken.replace("Command", "cmd").replace("Control", "ctrl"),
  ].join(" ");
}

function indexShortcut(item: Command): Command {
  if (!item.shortcut) return item;
  return {
    ...item,
    keywords: [
      item.keywords,
      item.group,
      shortcutTerms(item.shortcut),
      item.alternate && shortcutTerms(item.alternate),
    ].join(" "),
  };
}

interface PalettePluginOptions {
  choice: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  vaults: readonly Vault[];
  vaultNotes: readonly VaultNote[];
  openVaultNote: (vaultId: string, vaultName: string, path: string) => Promise<void>;
  /** A thread shows in the main column: its panels can open. */
  threadShown: boolean;
  draftShown: boolean;
  compact: boolean;
  rightExpanded: boolean;
  rightSidebarOpen: boolean;
  togglePanel?: () => void;
  summaryOpen?: boolean;
  toggleSummary?: () => void;
  toggleExpansion?: () => void;
  history: ThreadHistory;
  drafts: ThreadDrafts;
  threads: readonly SidebarItem[];
  onResumeDraft: (page: DraftPage) => void;
  onSelectThread: (id: string) => void;
  onFork?: () => void;
  onResumeSession: (session: SessionEntry) => void;
  leftSidebarOpen: boolean;
  onToggleLeftSidebar: () => void;
  onShowSidebarView: (view: SidebarView) => void;
  onShowPanel: (panel: RightPanel) => void;
  onOpenSources: () => void;
  onFindFile: (mode: "files" | "content" | "symbols") => void;
  onResumeSearch?: () => void;
  filePath?: string;
  onCloseFile?: () => void;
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
  choice,
  setTheme,
  vaults,
  vaultNotes,
  openVaultNote,
  threadShown,
  draftShown,
  compact,
  rightExpanded,
  rightSidebarOpen,
  togglePanel,
  summaryOpen,
  toggleSummary,
  toggleExpansion,
  history,
  drafts,
  threads,
  onResumeDraft,
  onSelectThread,
  onFork,
  onResumeSession,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onShowSidebarView,
  onShowPanel,
  onOpenSources,
  onFindFile,
  onResumeSearch,
  filePath,
  onCloseFile,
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
      keywords: "draft recent",
      opens: "threads",
      shortcut: isInstalledApp() ? "Ctrl+Tab" : undefined,
    },
    {
      id: "resume-thread",
      icon: "thread",
      title: "Resume thread",
      keywords: "session history local desktop ChatGPT Claude Code Codex Pi Antigravity",
      opens: "resume",
    },
    {
      id: "find-file",
      icon: "files",
      title: "Find file",
      keywords: "open file path",
      alternate: "Mod+O",
      shortcut: "Mod+Shift+K",
      run: () => onFindFile("files"),
    },
    {
      id: "search-files",
      icon: "search",
      title: "Search files",
      keywords: "contents grep repository",
      shortcut: "Mod+Shift+F",
      run: () => onFindFile("content"),
    },
    {
      id: "symbols",
      icon: "search",
      title: "Find symbol",
      keywords: "declarations project file",
      shortcut: "Mod+Shift+O",
      run: () => onFindFile("symbols"),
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
  if (onResumeSearch)
    go.push({
      id: "resume-search",
      title: "Resume search",
      icon: "search",
      shortcut: "Alt+R",
      run: onResumeSearch,
    });
  if (onCloseFile)
    go.push({
      id: "close-file",
      title: "Close file",
      icon: "arrow-left",
      shortcut: "Alt+W",
      run: onCloseFile,
    });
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
  if (onFork)
    go.push({
      id: "fork",
      title: "Fork in Med",
      icon: "fork",
      keywords: "branch Claude Code copy conversation",
      run: onFork,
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
  if (threadShown)
    view.push(
      {
        id: "new-tab",
        icon: "plus",
        title: "New tab",
        opens: "workspace",
        keywords: "workspace review file note changes",
      },
      {
        id: "show-review",
        title: "Show Review",
        icon: "review",
        shortcut: "Alt+1",
        run: () => onShowPanel("review"),
      },
      {
        id: "show-changes",
        title: "Show Changes",
        icon: "changes",
        shortcut: "Alt+2",
        keywords: "working diff uncommitted",
        run: () => onShowPanel("changes"),
      },
    );
  if (toggleSummary)
    view.push({
      id: "toggle-summary",
      icon: "inspector",
      title: summaryOpen ? "Hide Summary" : "Show Summary",
      keywords: "thread details inspector subagents agent spend context",
      run: toggleSummary,
    });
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
    if (onCloseFile) {
      help("File", "Find in file", "Mod+F");
      if (filePath && isMarkdownPath(filePath)) help("File", "Save note", "Mod+S");
      help("File", "Close file after dismissing search", "Escape");
    }
    if (draftShown) {
      help("New thread", "Start thread", "Mod+Enter");
      help("New thread", "Leave draft", "Escape");
    }
    if (threadShown && !rightExpanded) {
      help("Thread", "Find in thread", "Mod+F");
      help("Conversation", "Previous or next message", "[ ]");
      help("Conversation", "Previous or next prompt", "{ }");
      help("Conversation", "Focus the message box", "Enter");
      help("Message box", "Focus the conversation", "Escape");
      help("Message box", "Send message", "Enter");
      help("Message box", "New line", "Shift+Enter");
      help("Message box", "Cycle permission modes", "Shift+Tab");
      help("Message box", "Recall the latest queued message", "Up");
      const queue = viewSettings.followUp.get() === "queue";
      help("While working", "Send at the next step", queue ? "Mod+Shift+Enter" : "Mod+Enter");
      help("While working", "Queue for next turn", queue ? "Mod+Enter" : "Mod+Shift+Enter");
      help("Message box", "Choose a mention", "@");
    }
    if (!compact && (leftSidebarOpen || (threadShown && rightSidebarOpen && !rightExpanded))) {
      help("Divider", "Resize a column", "Left Right");
      help("Divider", "Reset column width", "Enter");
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
      title: draftTitle(draft),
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

  const resume = (desktopOnly: boolean): CommandPalettePlugin => ({
    id: desktopOnly ? "resume" : "resume-all",
    scopeSwitch: desktopOnly
      ? { label: "Desktop apps", next: "resume-all", hint: "Search all local sessions" }
      : { label: "All local", next: "resume", hint: "Search desktop apps only" },
    title: "Resume thread",
    placeholder: desktopOnly ? "Search threads…" : "Search sessions…",
    noun: desktopOnly ? "desktop threads" : "local sessions",
    items: () => [],
    async load(query, signal, preview) {
      const agents = { claude: "Claude Code", codex: "Codex", pi: "Pi", agy: "Antigravity" };
      const now = Date.now();
      const render = (sessions: SessionEntry[]) =>
        sessions.map((session) => {
          const folder = session.repository || session.cwd?.split("/").filter(Boolean).at(-1);
          return {
            id: session.agent + ":" + session.id,
            title: session.title,
            ...(session.application && { logo: desktopLogos[session.application] }),
            detail: [
              session.application ? desktopAppNames[session.application] : agents[session.agent],
              session.agent === "agy" && isDesktopAgy(session.id) ? "Read only" : undefined,
              folder,
            ]
              .filter(Boolean)
              .join(" · "),
            aside: Date.parse(session.updatedAt)
              ? relativeTime(Date.parse(session.updatedAt), now)
              : undefined,
            icon: "thread" as const,
            run: () => onResumeSession(session),
          };
        });
      let result = await findSessions(query, signal, "recent", desktopOnly);
      if (result.more === "local") {
        preview(render(result.sessions));
        result = await findSessions(query, signal, "local", desktopOnly);
      }
      if (result.more === "full") {
        preview(render(result.sessions));
        result = await findSessions(query, signal, "full", desktopOnly);
      }
      return render(result.sessions);
    },
  });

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
        // The panels belong to a thread: with a note or no thread, they do not list.
        ...(threadShown
          ? ([
              {
                id: "show-notes",
                group: "View",
                icon: "files",
                title: "Show Notes",
                keywords: "comments",
                run: () => onShowPanel("notes"),
              },
            ] as const)
          : []),
        ...view.map((item) => indexShortcut({ ...item, group: "View" })),
        ...customRootItems,
        {
          id: "follow-up",
          group: "Settings",
          icon: "clock",
          title:
            viewSettings.followUp.get() === "queue"
              ? "Send follow-ups at the next step by default"
              : "Queue follow-ups for the next turn by default",
          keywords: "steer agent while working queue send timing swap shortcuts",
          run: () =>
            viewSettings.followUp.set(viewSettings.followUp.get() === "queue" ? "now" : "queue"),
        },
        ...themes
          .filter((t) => t.value !== choice)
          .map(({ value, label, icon }) => ({
            id: `theme-${value}`,
            group: "Settings",
            icon,
            title: value === "system" ? "Follow system theme" : `Use ${label}`,
            keywords: "theme appearance color switch",
            run: () => setTheme(value),
          })),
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
    resume(true),
    resume(false),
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
