import { useWorkspace } from "@/v2/app/use-workspace";
import {
  documentTarget,
  panelTarget,
  reviewTarget,
  type Destination,
} from "@/v2/app/workspace-tabs";
import { workspacePicker } from "@/v2/app/WorkspaceTabs";
import FileWindow from "@/v2/app/FileWindow";
import { fileTarget } from "@/v2/behaviors/file-target";
import { useFileWindow, type Picker, type ReadingFile } from "@/v2/app/use-file-window";
import { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import { windowAction } from "@/v2/behaviors/window-keys";
import { focusSidebarToggle } from "@/v2/effects/focus";
import { platform } from "@/web/data/keys";
import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import { useThreadFork } from "@/v2/app/use-thread-fork";
import { Activity, useCallback, useMemo, useState } from "react";
import { createSettingWrites } from "@/v2/app/use-composer-settings";
import { createReplyDrafts } from "@/v2/app/reply-drafts";
import type { Thread } from "@/shared/threads";
import { threadsToSidebarItems } from "@/v2/app/daemon-adapter";
import { EmptyWorkspace } from "@/v2/app/EmptyWorkspace";
import { LeftSidebar } from "@/v2/app/LeftSidebar";
import { NewThreadPage } from "@/v2/app/pages/NewThreadPage";
import { NoteView } from "@/v2/app/NoteView";
import { createPalettePlugins } from "@/v2/app/palette-plugins";
import { ThreadWorkspace } from "@/v2/app/ThreadWorkspace";
import { PageView } from "@/v2/app/pages/PageView";
import { UpdateNotice } from "@/v2/app/UpdateNotice";
import type { MainMode, PageName, RightPanel, SidebarView } from "@/v2/app/types";
import { useCompactWorkspace } from "./use-compact-workspace";
import { useCustomPalettes } from "@/v2/app/use-custom-palettes";
import { useNewThread } from "@/v2/app/use-new-thread";
import { useNotifications } from "@/v2/app/use-notifications";
import { usePageAddress, useThreadEntry } from "@/v2/app/use-page-address";
import { useReviewLinkFallback } from "@/v2/app/use-review-link";
import { useSeenMarks } from "@/v2/app/use-seen-marks";
import { useSidebarList } from "@/v2/app/use-sidebar-list";
import { useThemeMode } from "@/v2/app/use-theme-mode";
import { useThreadHistory } from "@/v2/app/use-thread-history";
import { useUpdateNotice } from "@/v2/app/use-update-notice";
import { useVaultNotes } from "@/v2/app/use-vault-notes";
import type { ReadingPositions } from "@/v2/behaviors/scroll-anchor";
import { WorkspaceBar } from "@/v2/app/WorkspaceBar";
import { isDraftPage, pageOver, modeOfPath, reviewIdOfPath } from "@/v2/behaviors/main-mode";
import { threadOfOpenedReview } from "@/v2/behaviors/pull-inbox";
import { useWindowEvent } from "@/v2/effects/use-event";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { CommandPalette } from "@/v2/primitives/CommandPalette";
import { TooltipLayer } from "@/v2/primitives/Tooltip";
import { ThemeScope } from "@/v2/theme/ThemeScope";
import { keepSession } from "@/web/data/found-threads";
import { openThread } from "@/web/data/tabs";
import { browserFetch } from "@/web/data/live";
import { useThreads } from "@/web/data/threads";

/**
 * The `/v2` window. It holds what the whole window shares: the theme, which
 * sidebars are open, which thread is active and what covers it. It lays out
 * the left sidebar, the workspace bar, and the active thread's workspace.
 */
export default function MedV2App() {
  const [comments] = useState(createDocumentDrafts);
  const [positions] = useState<ReadingPositions>(() => new Map());
  const [drafts] = useState(createReplyDrafts);
  const [settingWrites] = useState(createSettingWrites);
  const { theme, choice, setTheme } = useThemeMode();
  const compact = useCompactWorkspace();
  // Keep the desktop layout when the window returns from a narrow split.
  const desktopList = useState(true);
  const compactList = useState(false);

  // A link opens the document edge to edge, across resizes. Revealing the
  // thread list here leaves the normal desktop and phone layouts alone.
  const [requestedReview, setRequestedReview] = useState<{
    id: string;
    thread: string;
    title: string;
  } | null>(null);
  const [pendingReviewId, setPendingReviewId] = useState<string | null>(() =>
    reviewIdOfPath(location.pathname),
  );
  const linkedList = useState(false);
  const [leftSidebarOpen, setLeftSidebarOpen] =
    requestedReview || pendingReviewId ? linkedList : compact ? compactList : desktopList;
  const [sidebarView, setSidebarView] = useState<SidebarView>("threads");

  const [summaryThread, setSummaryThread] = useState<string | null>(null);
  // The open panel fills the workspace. A closed sidebar forgets it.
  const [rightExpandedWanted, setRightExpanded] = useState(false);

  // The address can name a page (`/usage`) or a review (`/r/<code>`).
  const [mainMode, setMainMode] = useState<MainMode>(() =>
    modeOfPath(location.pathname, location.search),
  );
  const shownPage = mainMode.kind === "page" ? mainMode.page : null;
  const previous = mainMode.kind === "page" ? mainMode.previous : undefined;
  const covered = previous ?? mainMode;
  const openPage = useCallback(
    (page: PageName) => {
      if (compact) setLeftSidebarOpen(false);
      setPendingReviewId(null);
      setRequestedReview(null);
      setSidebarView("threads");
      setMainMode((current) => pageOver(current, page));
    },
    [
      compact,
      setLeftSidebarOpen,
      setSidebarView,
      setMainMode,
      setPendingReviewId,
      setRequestedReview,
    ],
  );
  const backToThread = () => {
    if (compact) setLeftSidebarOpen(false);
    setPendingReviewId(null);
    setMainMode(previous ?? { kind: "thread" });
  };
  // A footer row opens its page, or, while its page shows, goes back to the thread.
  const togglePage = (page: PageName) => {
    if (compact) setLeftSidebarOpen(false);
    if (shownPage === page) backToThread();
    else openPage(page);
  };
  // The open palette and the list it opened on; null while it is closed.
  const [palette, setPalette] = useState<{ pluginId?: string } | null>(null);
  // A notice leaves after 5 seconds.
  const [statusNotice, setStatusNotice] = useExpiringState<string>(5000);
  const updateNotice = useUpdateNotice();

  // Live daemon threads subscription.
  const [needsLaunch, setNeedsLaunch] = useState(false);
  const unauthorized = useCallback(() => setNeedsLaunch(true), []);
  const threadList = useThreads(browserFetch, unauthorized);
  const liveThreads = useMemo(
    () => (threadList?.threads ?? []).filter((t) => !t.superagent),
    [threadList],
  );
  const liveSidebarItems = useMemo(() => threadsToSidebarItems(liveThreads), [liveThreads]);

  // The list follows the host's threads; a new thread keeps the selection until its row is there.
  const [sidebar, dispatchSidebar] = useSidebarList(liveSidebarItems);

  const activeThreadId = pendingReviewId ? null : sidebar.selectedId;
  // No other thread stands in: while the selected thread is not in the list yet, none shows.
  const activeThread: Thread | undefined = useMemo(
    () => liveThreads.find((t) => t.id === activeThreadId),
    [liveThreads, activeThreadId],
  );
  const workspace = useWorkspace(activeThread, compact);
  const tab = workspace.active;
  const rightSidebarOpen = !!requestedReview || workspace.visible;
  usePageAddress(
    shownPage,
    pendingReviewId,
    requestedReview,
    covered.kind === "note" ? covered.path : null,
    (page) => {
      const previousThread: unknown = window.history.state?.medThread;
      if (
        !page &&
        typeof previousThread === "string" &&
        liveSidebarItems.some((item) => item.id === previousThread && !item.archived)
      ) {
        dispatchSidebar({ type: "select", id: previousThread });
        const previousTab: unknown = window.history.state?.medTab;
        if (activeThreadId === previousThread && typeof previousTab === "string")
          workspace.select(previousTab);
      }
      setRequestedReview(null);
      if (compact) setLeftSidebarOpen(false);
      setPendingReviewId(null);
      setSidebarView("threads");
      setMainMode((current) =>
        page
          ? pageOver(current, page)
          : location.pathname.startsWith("/vault/")
            ? modeOfPath(location.pathname, location.search)
            : previous?.kind === "note"
              ? previous
              : { kind: "thread" },
      );
    },
    (reviewId) => {
      setRequestedReview(null);
      setPendingReviewId(reviewId);
      setMainMode({ kind: "thread" });
    },
    readFile,
    workspace.visible ? tab?.id : undefined,
  );
  if (rightExpandedWanted && !compact && !rightSidebarOpen) setRightExpanded(false);
  const changeRightSidebar = (open: boolean) => {
    if (!open) setRequestedReview(null);
    workspace.show(open);
  };
  const returnToThread = () => {
    setPendingReviewId(null);
    setRequestedReview(null);
    if (compact) {
      setLeftSidebarOpen(false);
      workspace.show(false);
    } else setRightExpanded(false);
  };
  // Resolve deep links once the thread list arrives, or reopen from archive.
  const deepLinkedThread = pendingReviewId
    ? liveThreads.find(
        (entry) =>
          entry.id === pendingReviewId ||
          entry.reviews.some((review) => review.id === pendingReviewId),
      )
    : undefined;
  const showLinkedThread = (thread: Thread) => {
    if (compact) setLeftSidebarOpen(false);
    const matchedReview = thread.reviews.find((review) => review.id === pendingReviewId);
    setPendingReviewId(null);
    if (matchedReview) {
      setRequestedReview({ id: matchedReview.id, thread: thread.id, title: matchedReview.title });
      linkedList[1](false);

      setRightExpanded(false);
    } else setRequestedReview(null);
    dispatchSidebar({ type: "select", id: thread.id, awaited: !deepLinkedThread });
    setMainMode({ kind: "thread" });
    setSidebarView("threads");
    if (thread.reviews.length > 0) {
      workspace.open(reviewTarget(thread, matchedReview?.id), thread);
    }
  };
  if (deepLinkedThread) showLinkedThread(deepLinkedThread);
  const reviewError = useReviewLinkFallback(
    threadList && !deepLinkedThread ? pendingReviewId : null,
    showLinkedThread,
  );

  // Do not show or mark an unrelated default thread read while resolving a link.
  if (requestedReview && activeThread && activeThread.id !== requestedReview.thread)
    setRequestedReview(null);
  useThreadEntry(activeThread?.id, shownPage);
  const currentFile =
    rightSidebarOpen &&
    !(compact && leftSidebarOpen) &&
    mainMode.kind === "thread" &&
    tab?.target.kind === "file"
      ? tab.target.file
      : undefined;
  const files = useFileWindow(mainMode, activeThreadId, currentFile);
  const hasOpenThread = liveSidebarItems.some((item) => !item.archived);

  const canExpandRight =
    !compact && Boolean(activeThread) && mainMode.kind === "thread" && rightSidebarOpen;
  const rightExpanded = compact
    ? rightSidebarOpen && Boolean(activeThread) && mainMode.kind === "thread"
    : (!!requestedReview || rightExpandedWanted) && canExpandRight;

  // The shown thread is marked seen on the host, unless the user marked it unread.
  // A thread under a note or a page does not show: it is marked when it shows again.
  const workspaceVisible =
    !files.file && mainMode.kind === "thread" && !(compact && leftSidebarOpen);
  const seenMarks = useSeenMarks(workspaceVisible && !rightExpanded ? activeThread : undefined);

  const selectThread = (id: string, awaitDelivery = false) => {
    returnToThread();
    seenMarks.visit(id);
    dispatchSidebar({ type: "select", id, awaited: awaitDelivery });
    setMainMode({ kind: "thread" });
    setSidebarView("threads");
  };

  const newThread = useNewThread({
    page: shownPage,
    repos: threadList?.repositories,
    suggested: activeThread?.repository?.id,
    onOpen: openPage,
    onStarted: (id) => selectThread(id, true),
    onNotice: setStatusNotice,
  });
  const begin = newThread.begin;

  // The threads that Back and Forward can go to; null while the list is unknown.
  const openThreadIds = useMemo(
    () =>
      threadList
        ? new Set([
            ...liveSidebarItems.filter((item) => !item.archived).map((item) => item.id),
            ...newThread.pages,
            // The current page stays in history if its last character was erased.
            ...(newThread.open ? [newThread.id] : []),
          ])
        : null,
    [threadList, liveSidebarItems, newThread.pages, newThread.open, newThread.id],
  );
  const threadHistory = useThreadHistory(
    newThread.open ? newThread.id : activeThread?.id,
    openThreadIds,
    (id) => {
      const draftPage = newThread.pages.find((page) => page === id);
      if (draftPage) {
        openPage(draftPage);
        return;
      }
      if (previous && id === activeThread?.id) {
        backToThread();
        newThread.restoreFocus();
        return;
      }
      setSidebarView("threads");
      returnToThread();
      dispatchSidebar({ type: "select", id });
      setMainMode({ kind: "thread" });
    },
  );

  function closeFile() {
    if (compact) setLeftSidebarOpen(false);
    files.close();
  }
  const history = files.file
    ? { ...threadHistory, canGoBack: true, goBack: closeFile }
    : threadHistory;
  // Notifications (live needs-you threads + comment replies).
  const notifications = useNotifications(liveThreads, sidebarView === "notifications");

  // Live session hooks live inside ThreadWorkspace (kept mounted while viewing notes).
  // The session's slash commands stay there too: no copy here to go stale.

  // Real Obsidian vaults & files (for Notes panel + ⌘K Obsidian Notes plugin).
  const {
    vaults,
    vaultNotes,
    openVaultNote: showVaultNote,
    followNoteLink,
    resolveLink,
    noteTriggerOptions,
  } = useVaultNotes(setMainMode, rightSidebarOpen && tab?.target.kind === "notes");

  const openVaultNote = (...args: Parameters<typeof showVaultNote>) => {
    if (compact) setLeftSidebarOpen(false);
    setPendingReviewId(null);
    setRequestedReview(null);
    if (activeThread && mainMode.kind === "thread" && !files.file) {
      const [vaultId, vaultName, path] = args;
      openTab({ kind: "note", note: { vaultId, vaultName, path } });
      return Promise.resolve();
    }
    return showVaultNote(...args);
  };
  const openPalette = (pluginId?: string) => setPalette({ pluginId });
  function findFile(mode: Picker["mode"] | "symbols", resume = false) {
    // Read the draft selection on demand, without subscribing the whole
    // window to each edit in the prompt.
    const draft = newThread.open
      ? (newThread.drafts.find(newThread.id) ?? newThread.blank)
      : undefined;
    const target = fileTarget(newThread.repos, activeThread, draft);
    if (!target && draft?.repositoryId) {
      setStatusNotice("Choose a repository for this draft before opening its files.");
      return;
    }
    const path = target?.path;
    if (!path && !vaults.length) {
      setStatusNotice("Add a repository or vault in Sources to find files.");
      return;
    }
    if (!path && mode !== "files") {
      setStatusNotice("Add a repository in Sources to search code.");
      return;
    }
    files.find(
      {
        mode,
        source: path ? { kind: "worktree", repo: path } : undefined,
        label: target?.label,
      },
      resume,
    );
  }
  // A resumed search respects a changed draft repository.
  const previousPicker = files.picker?.picker;
  const resumeSearch = previousPicker ? () => findFile(previousPicker.mode, true) : undefined;
  const threadShown = !files.file && Boolean(activeThread) && mainMode.kind === "thread";
  // Summary belongs to the current conversation. Covering it with a file,
  // page or full-width panel preserves both the summary and the last panel.
  if (summaryThread && summaryThread !== activeThreadId) setSummaryThread(null);
  const summaryOpen = !!summaryThread && summaryThread === activeThreadId;
  const closeSummary = (restoreFocus = true) => {
    setSummaryThread(null);
    if (!restoreFocus) return;
    document
      .querySelector<HTMLElement>('[data-slot="summary-toggle"]')
      ?.focus({ preventScroll: true });
  };
  const toggleSummary =
    threadShown && !rightExpanded
      ? () => {
          if (compact) setLeftSidebarOpen(false);
          if (summaryOpen) closeSummary();
          else setSummaryThread(activeThreadId);
        }
      : undefined;
  const toggleThreads = () => {
    setLeftSidebarOpen((open) => !open);
    focusSidebarToggle();
  };
  function openTab(target: Destination, expand = false) {
    if (!activeThread) return;
    if (
      requestedReview &&
      (target.kind !== "review" || target.pull || target.reviewId !== requestedReview.id)
    ) {
      setRequestedReview(null);
      if (!compact) setRightExpanded(true);
    }
    if (expand && !compact) setRightExpanded(true);
    if (compact) setLeftSidebarOpen(false);
    workspace.open(target);
  }
  function showPanel(panel: RightPanel) {
    if (activeThread) openTab(panelTarget(activeThread, panel));
  }
  function openPull(url: string) {
    if (activeThread) openTab(reviewTarget(activeThread, undefined, url));
  }
  function readFile(file: ReadingFile, origin?: HTMLElement) {
    if (threadShown) {
      if (origin) files.remember(origin);
      openTab(documentTarget(file));
    } else files.open(file, origin);
  }
  function closeTab(id: string) {
    if (id === tab?.id) setRequestedReview(null);
    if (workspace.tabs.length === 1) {
      setRightExpanded(false);
      if (tab?.target.kind === "file") files.restore();
      focusSidebarToggle("right");
    }
    workspace.close(id);
  }
  const newTab = () => openPalette("workspace");
  const workspaceControls = {
    ...workspace,
    close: closeTab,
    open: openTab,
    newTab,
    select: (id: string) => {
      if (requestedReview && id !== tab?.id) {
        setRequestedReview(null);
        if (!compact) setRightExpanded(true);
      }
      workspace.select(id);
    },
  };
  const togglePanel = threadShown
    ? () => {
        if (compact) setLeftSidebarOpen(false);
        changeRightSidebar(!rightSidebarOpen);
        if (rightSidebarOpen) focusSidebarToggle("right");
      }
    : undefined;
  const toggleExpansion =
    !files.file && (canExpandRight || (requestedReview && rightExpanded))
      ? requestedReview
        ? returnToThread
        : () => setRightExpanded((expanded) => !expanded)
      : undefined;

  // CodeMirror binds Mod+Shift+K to deleteLine. Claim Med's file shortcut
  // before an editor can change the document as a side effect of navigation.
  useWindowEvent(
    "keydown",
    (event) => {
      if (
        (!event.metaKey && !event.ctrlKey) ||
        !event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== "k" ||
        event.defaultPrevented ||
        composing(event) ||
        palette ||
        files.picker?.open ||
        files.symbols?.open ||
        document.querySelector('dialog[open],[role="dialog"],[role="menu"]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) findFile("files");
    },
    { capture: true },
  );

  useWindowEvent("keydown", (event) => {
    if (
      palette ||
      files.picker?.open ||
      files.symbols?.open ||
      event.defaultPrevented ||
      composing(event)
    )
      return;
    // No DOM queries for ordinary typing. Keys already used by a local
    // control, a menu, or a dialog never reach the window's commands.
    if (
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.key !== "?" &&
      event.key !== "Escape"
    )
      return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const editing = !!target?.matches("input, textarea, select") || !!target?.isContentEditable;
    const action = windowAction(event, platform === "mac", editing);
    if (
      !action ||
      document.querySelector(
        'dialog[open], [role="dialog"], [role="menu"], [data-slot="sidebar-lifted"]',
      )
    )
      return;
    const run = (command?: () => void) => {
      if (!command) return;
      event.preventDefault();
      if (!event.repeat) command();
    };
    switch (action) {
      case "resume-search":
        return run(resumeSearch);
      case "close-file":
        return run(
          files.file
            ? closeFile
            : threadShown && rightSidebarOpen && tab
              ? () => closeTab(tab.id)
              : undefined,
        );
      case "symbols":
      case "files":
      case "content":
        return run(() => findFile(action));
      case "review":
      case "changes":
        return run(threadShown ? () => showPanel(action) : undefined);
      case "commands":
        return run(() => openPalette());
      case "shortcuts":
      case "threads":
        return run(() => openPalette(action));
      case "new":
        return run(() => begin());
      case "sidebar":
        return run(toggleThreads);
      case "panel":
        return run(togglePanel);
      case "expand":
        return run(toggleExpansion);
      case "back":
        return run(history.canGoBack ? history.goBack : undefined);
      case "forward":
        return run(history.canGoForward ? history.goForward : undefined);
      case "escape": {
        if (editing && !target?.matches('[data-slot="task-editor"]')) return;
        if (compact && leftSidebarOpen) return run(toggleThreads);
        if (files.file) return run(closeFile);
        if (newThread.open)
          return run(() => {
            backToThread();
            newThread.restoreFocus();
          });
        if (rightExpanded || pendingReviewId) return run(returnToThread);
        if (threadShown && summaryOpen) return run(closeSummary);
        if (
          threadShown &&
          rightSidebarOpen &&
          tab &&
          (tab.target.kind === "file" || tab.target.kind === "note") &&
          target?.closest('[data-slot="v2-right-sidebar"]')
        )
          return run(() => closeTab(tab.id));
      }
    }
  });

  const fork = useThreadFork(
    threadShown ? activeThread?.id : undefined,
    compact,
    drafts,
    (id) => selectThread(id, true),
    setStatusNotice,
  );

  const customPalettes = useCustomPalettes(Boolean(palette), setStatusNotice);

  // The switcher and shortcut guide only collect rows when the palette is open.
  const palettePlugins = palette
    ? createPalettePlugins({
        choice,
        setTheme,
        vaults,
        vaultNotes,
        openVaultNote,
        threadShown,
        draftShown: !files.file && newThread.open,
        compact,
        onFindFile: findFile,
        onResumeSearch: resumeSearch,
        filePath: files.file?.path ?? currentFile?.path,
        onCloseFile: files.file
          ? closeFile
          : currentFile && tab
            ? () => closeTab(tab.id)
            : undefined,
        history,
        rightSidebarOpen,
        rightExpanded,
        togglePanel,
        summaryOpen,
        toggleSummary,
        toggleExpansion,
        drafts: newThread.drafts,
        threads: sidebar.items,
        onResumeDraft: newThread.resume,
        onSelectThread: selectThread,
        onFork:
          threadShown && activeThread?.agent === "claude" && activeThread.kind === "session"
            ? () => void fork()
            : undefined,
        onResumeSession: (session) => {
          // Reuse the canonical tab, including sessions held through ACP.
          const opening = session.thread
            ? openThread(session.thread.id, true, browserFetch)
            : keepSession({ session: session.agent + ":" + session.id });
          void opening.then(
            (opened) => {
              if ("superagent" in opened && opened.superagent)
                setStatusNotice("This thread is not available in this window.");
              else selectThread(opened.id, true);
            },
            (error: unknown) =>
              setStatusNotice(
                error instanceof Error ? error.message : "Could not resume this thread.",
              ),
          );
        },
        leftSidebarOpen,
        onToggleLeftSidebar: toggleThreads,
        onShowSidebarView: (view) => {
          setLeftSidebarOpen(true);
          setSidebarView(view);
        },
        onShowPanel: showPanel,
        onOpenArchived: () => openPage("archived"),
        onOpenSources: () => openPage("sources"),
        onNewThread: () => begin(),
        onRestart: updateNotice.restart,
        customRootItems: customPalettes.rootItems,
        customPlugins:
          threadShown && activeThread
            ? [
                ...customPalettes.scopePlugins,
                workspacePicker(
                  activeThread,
                  workspaceControls,
                  () => findFile("files"),
                  vaultNotes,
                ),
              ]
            : customPalettes.scopePlugins,
      })
    : [];

  return (
    <ThemeScope theme={theme} data-slot="med-v2-app" xstyle={styles.app}>
      {/* Full-height Left Sidebar matching original Med 1:1 */}
      {leftSidebarOpen && (
        <LeftSidebar
          compact={compact}
          view={sidebarView}
          onViewChange={setSidebarView}
          connecting={threadList === null}
          sidebar={sidebar}
          dispatchSidebar={dispatchSidebar}
          history={history}
          notifications={notifications}
          page={shownPage}
          drafts={newThread.drafts}
          replies={drafts}
          onOpenDraft={newThread.resume}
          onTogglePage={togglePage}
          onHide={() => setLeftSidebarOpen(false)}
          onNewThread={() => begin()}
          onSelectThread={selectThread}
          onUnreadChange={seenMarks.markUnread}
        />
      )}

      {/* Right Workspace Area: 36px Top Bar + Main Canvas + Right Panel */}
      <div
        data-slot="workspace-area"
        {...stylex.props(styles.workspace, compact && leftSidebarOpen && styles.hidden)}
      >
        <WorkspaceBar
          leftSidebarOpen={leftSidebarOpen}
          onShowLeftSidebar={() => setLeftSidebarOpen(true)}
          mainMode={mainMode}
          file={files.file}
          onCloseFile={closeFile}
          onFindFile={() => findFile("files")}
          onBackToThread={() => {
            backToThread();
            if (newThread.open) newThread.restoreFocus();
          }}
          activeThread={activeThread}
          statusNotice={statusNotice}
          onDismissNotice={() => setStatusNotice(null)}
          onNotice={setStatusNotice}
          onNewThreadInRepo={begin}
          onOpenPulls={() => openPage("pulls")}
          onOpenPalette={() => openPalette(undefined)}
          rightSidebarOpen={rightSidebarOpen}
          onRightSidebarOpenChange={changeRightSidebar}
          workspace={threadShown ? workspaceControls : undefined}
          onOpenPull={openPull}
          panelName={tab?.title ?? "workspace"}
          onRightPanelChange={showPanel}
          rightExpanded={rightExpanded}
          summaryOpen={summaryOpen}
          onToggleSummary={toggleSummary}
          onToggleRightExpanded={toggleExpansion}
        />

        {(files.picker || (files.symbols && !currentFile) || files.file) && (
          <FileWindow
            activeFile={currentFile}
            symbols={currentFile ? null : files.symbols}
            picker={files.picker}
            file={files.file}
            vaults={vaults}
            onOpen={(file) => {
              if (compact) setLeftSidebarOpen(false);
              readFile(file);
            }}
            onClose={closeFile}
            onCancel={files.cancel}
          />
        )}
        <div {...stylex.props(files.file ? styles.hidden : styles.contents)}>
          {/* A note or a page covers the thread, which stays mounted under it: its stream and draft stay. */}
          <Activity mode={previous ? "hidden" : "visible"}>
            {covered.kind === "note" && (
              <NoteView
                key={`${covered.vaultId}\0${covered.path}`}
                note={covered}
                drafts={comments(`note:${covered.vaultId}\0${covered.path}`)}
                close={backToThread}
                onFollowLink={followNoteLink}
                onNotice={setStatusNotice}
              />
            )}
            {covered.kind === "page" && covered.page !== "new" && !isDraftPage(covered.page) && (
              <PageView
                page={covered.page}
                threads={liveThreads}
                theme={choice}
                onThemeChange={setTheme}
                threadOfReview={(reviewId, withAgent) =>
                  threadOfOpenedReview(liveThreads, reviewId, withAgent)
                }
                onOpenThread={(threadId) => selectThread(threadId, true)}
                onOpenSources={() => openPage("sources")}
                onOpenNotes={() => openPalette("obsidian")}
              />
            )}
          </Activity>
          {newThread.open && (
            <NewThreadPage
              key={newThread.id}
              form={newThread}
              onOpenSources={() => openPage("sources")}
            />
          )}

          {!activeThread ? (
            mainMode.kind === "thread" && (
              <EmptyWorkspace
                pendingReview={Boolean(pendingReviewId)}
                reviewError={reviewError}
                onDismissReview={() => {
                  returnToThread();
                  if (compact) compactList[1](true);
                  else desktopList[1](true);
                }}
                needsLaunch={!threadList && needsLaunch}
                waiting={
                  !!pendingReviewId ||
                  threadList === null ||
                  activeThreadId !== null ||
                  hasOpenThread
                }
                rightSidebarOpen={rightSidebarOpen && !pendingReviewId && !requestedReview}
                onNewThread={() => begin()}
              />
            )
          ) : (
            <ThreadWorkspace
              key={activeThread.id}
              positions={positions}
              comments={comments}
              drafts={drafts}
              settingWrites={settingWrites}
              thread={activeThread}
              onReadFile={readFile}
              hidden={!workspaceVisible}
              rightSidebarOpen={rightSidebarOpen}
              workspace={workspaceControls}
              summaryOpen={summaryOpen}
              onCloseSummary={closeSummary}
              rightExpanded={rightExpanded}
              symbols={currentFile ? files.symbols : null}
              cancelPicker={files.cancel}
              vaults={vaults}
              resolveLink={resolveLink}
              noteTriggerOptions={noteTriggerOptions}
              vaultNotes={vaultNotes}
              onOpenVaultNote={openVaultNote}
              onOpenObsidianPalette={() => openPalette("obsidian")}
              onFork={fork}
              onNotice={setStatusNotice}
            />
          )}
        </div>
      </div>
      {/* The ⌘K palette: commands, notes, and user custom YAML palettes */}
      {palette && (
        <CommandPalette
          plugins={palettePlugins}
          initialPluginId={palette.pluginId}
          onScopeChange={customPalettes.handleScopeChange}
          onBack={customPalettes.handleBack}
          onClose={() => {
            customPalettes.handleScopeChange(undefined);
            setPalette(null);
          }}
        />
      )}

      <UpdateNotice state={updateNotice} />
      <TooltipLayer />
    </ThemeScope>
  );
}

const styles = stylex.create({
  app: {
    position: "fixed",
    inset: 0,
    height: "100dvh",
    width: "100vw",
    display: "flex",
    overflow: "hidden",
  },
  contents: { display: "contents" },
  hidden: { display: "none" },
  workspace: {
    flex: "1",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
});
