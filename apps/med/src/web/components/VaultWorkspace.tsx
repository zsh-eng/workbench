import { workspaceAddress } from "../data/workspace-address";
import { useDocumentTitle } from "../data/document-title";
import { ToolButton } from "./ToolButton";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { createApi } from "../data/api";
import { z } from "zod";
import { localReadSchema, type LocalRead } from "../../shared/local-file";
import type { BrowseEntry } from "../../shared/browse";
import { FullFileView, preloadFileEditor } from "./FullFileView";
import { FileViewTabs } from "./FileViewTabs";
import { RepositoryFiles } from "./RepositoryFiles";
import { FilePicker } from "./FilePicker";
import { CommandDialog, type ReviewCommand } from "./Controls";
import { createEditorDrafts } from "../data/editor-drafts";
import { ThemePicker } from "./ThemePicker";
import { Icon } from "./Icon";
import { SourcesPage, type Source } from "./SourcesPage";
import { SettingsPage, type SettingsSection } from "./settings/SettingsPage";
import { settingsCommands } from "./settings/settings-commands";
import { OPEN_PULL_EVENT, PULLS_PATH, PullRequestsPage, type OpenPull } from "./PullRequestsPage";
import { DashboardsPage } from "./dashboards/DashboardsPage";
import { isDashboardsAddress } from "../data/dashboards";
import { UsagePage } from "./UsagePage";
import { USAGE_PATH } from "../data/usage-report";
import { readPullInbox } from "../data/pull-inbox";
import { useAgentPresets } from "../data/owned-session";
import { ui } from "../theme.stylex";
import "./VaultWorkspace.css";
import { visibleElement } from "../data/palette-focus";
import { findSources, SOURCES_CHANGED } from "../data/setup";
import { whenIdle } from "../data/idle";
const api = createApi(globalThis.fetch.bind(globalThis), "");
const request = async (action: string, body: object = {}, signal?: AbortSignal) =>
  api.json(`/api/service/${action}`, z.any(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
interface VaultTab {
  file: LocalRead;
}
/** Open notes, and their bytes, that the vault's row holds. */
const TAB_LIMIT = 24;
const TAB_BYTES = 32 * 1024 * 1024;
const SECTIONS: SettingsSection[] = [
  "appearance",
  "code",
  "open-in",
  "files",
  "sources",
  "agents",
  "grafana",
  "file",
];
/** The part of Settings that the address opens: /settings, or /settings/open-in. */
const settingsSection = (): SettingsSection | null => {
  if (location.pathname === "/settings") return "appearance";
  const part = /^\/settings\/([a-z-]+)\/?$/.exec(location.pathname)?.[1];
  return SECTIONS.find((section) => section === part) ?? null;
};
const decodePath = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const route = () => ({
  visible:
    location.pathname === "/sources" ||
    location.pathname === PULLS_PATH ||
    location.pathname === USAGE_PATH ||
    isDashboardsAddress(location.pathname) ||
    location.pathname.startsWith("/vault/") ||
    settingsSection() !== null,
  settings: settingsSection(),
  pulls: location.pathname === PULLS_PATH,
  dashboards: isDashboardsAddress(location.pathname),
  usage: location.pathname === USAGE_PATH,
  id: location.pathname.startsWith("/vault/") ? decodePath(location.pathname.slice(7)) : "",
  file: new URLSearchParams(location.search).get("file") ?? "",
});

/** The vault, sources, settings, and pull requests pages. The review stays mounted beneath
 * them, so returning to it keeps its place. */
export function VaultWorkspace({ children }: { children: ReactNode }) {
  const [locationState, setLocationState] = useState(route);
  const pullAgents = useAgentPresets(locationState.pulls);
  const [reviewMounted, setReviewMounted] = useState(() => !route().visible);
  if (!locationState.visible && !reviewMounted) setReviewMounted(true);
  // The threads mount beneath these pages once the browser is idle, so the
  // threads in view load and the first one opens at once.
  useEffect(() => {
    if (!reviewMounted) return whenIdle(() => setReviewMounted(true));
  }, [reviewMounted]);
  // Notes open in the editor; load it while the vault is idle.
  const vaultShown = Boolean(locationState.id);
  useEffect(() => {
    if (!vaultShown) return;
    const timer = setTimeout(preloadFileEditor, 200);
    return () => clearTimeout(timer);
  }, [vaultShown]);
  const [sources, setSources] = useState<Source[]>([]);
  const [home, setHome] = useState<string>();
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [statusTick, setStatusTick] = useState(0);
  const [manifest, setManifest] = useState<{ id: string; entries: BrowseEntry[] }>({
    id: "",
    entries: [],
  });
  const [file, setFile] = useState<LocalRead>();
  const [tabs, setTabs] = useState<VaultTab[]>([]);
  const [backlinkState, setBacklinks] = useState<{
    key: string;
    links: { source: string; line: number }[];
  }>({ key: "", links: [] });
  const [error, setError] = useState("");
  const [themes, setThemes] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sidebar, setSidebar] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(300);
  const [refresh, setRefresh] = useState(0);
  const [line, setLine] = useState<number>();
  const [drafts] = useState(createEditorDrafts);
  useSyncExternalStore(drafts.subscribe, drafts.getSnapshot);
  const generation = useRef(0);
  const retainedTabs = useRef<VaultTab[]>([]);
  const surface = useRef<HTMLDivElement>(null);
  const source = sources.find((s) => s.id === locationState.id);
  useDocumentTitle(
    locationState.file.split("/").at(-1) || source?.name || "Sources",
    2,
    locationState.visible,
  );
  const entries = useMemo(
    () => (manifest.id === locationState.id ? manifest.entries : []),
    [manifest, locationState.id],
  );
  const currentFile =
    file?.vault?.id === locationState.id && file.vault.path === locationState.file
      ? file
      : undefined;
  const currentTabs = tabs.filter((tab) => tab.file.vault?.id === locationState.id);
  const backlinks =
    backlinkState.key === `${locationState.id}:${locationState.file}` ? backlinkState.links : [];
  const updateTabs = useCallback((next: VaultTab[]) => {
    retainedTabs.current = next;
    setTabs(next);
  }, []);
  const navigate = useCallback((path: string) => {
    const url = workspaceAddress(path);
    if (location.pathname + location.search !== url) history.pushState(null, "", url);
    setLocationState(route());
    // Workspaces remember the vault's address for the next visit.
    window.dispatchEvent(new Event("med:location"));
  }, []);
  const open = useCallback(
    (path: string, at?: number) => {
      const cached = retainedTabs.current.find(
        (tab) => tab.file.vault?.id === locationState.id && tab.file.vault.path === path,
      );
      if (cached) setFile(cached.file);
      setLine(at);
      navigate(`/vault/${locationState.id}?${new URLSearchParams({ file: path })}`);
    },
    [locationState.id, navigate],
  );
  // The vault's files, the most recently shown first: a closed tab gives the
  // screen back to the file that showed before it.
  const recent = useRef<string[]>([]);
  const currentPath = currentFile?.path;
  useEffect(() => {
    if (currentPath)
      recent.current = [currentPath, ...recent.current.filter((path) => path !== currentPath)];
  }, [currentPath]);
  /** Closes tabs by file path. When the file on screen closes, `show` shows,
   * or else the file that showed before it. */
  const closeTabs = useCallback(
    (paths: string[], show?: string) => {
      if (paths.some((path) => drafts.get(path)?.dirty || drafts.get(path)?.saving)) {
        setError("Save or discard this draft before closing the file.");
        return;
      }
      const next = retainedTabs.current.filter((tab) => !paths.includes(tab.file.path));
      updateTabs(next);
      recent.current = recent.current.filter((path) => !paths.includes(path));
      setError("");
      if (currentFile && paths.includes(currentFile.path)) {
        const shown = next.filter((tab) => tab.file.vault?.id === locationState.id);
        const target =
          [show, ...recent.current]
            .map((path) => shown.find((tab) => tab.file.path === path))
            .find(Boolean) ?? shown.at(-1);
        if (target) open(target.file.vault!.path);
        else navigate(`/vault/${locationState.id}`);
      }
    },
    [drafts, currentFile, locationState.id, navigate, open, updateTabs],
  );
  useEffect(() => {
    const pop = () => {
      setLine(undefined);
      setLocationState(route());
      setCommandsOpen(false);
      setPickerOpen(false);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (drafts.hasDirty()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [drafts]);
  const registered = useRef<string>(undefined);
  /** Reads the registered sources now, as after Sources adds one. */
  const readSources = useCallback(async () => {
    const result = await request("status");
    setSources(result.sources);
    setHome(typeof result.home === "string" ? result.home : undefined);
    setSourcesLoaded(true);
    // The reviews beneath started with the sources of the first read.
    const ids = result.sources.map((source: Source) => source.id).join(" ");
    if (registered.current !== undefined && registered.current !== ids)
      window.dispatchEvent(new Event(SOURCES_CHANGED));
    registered.current = ids;
  }, []);
  // A later visit shows what it reads then: sources may come or go meanwhile.
  if (!locationState.visible && sourcesLoaded) setSourcesLoaded(false);
  useEffect(() => {
    if (!locationState.visible) return;
    let cancelled = false,
      busy = false;
    const update = async () => {
      if (busy) return;
      busy = true;
      try {
        await readSources();
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        busy = false;
      }
    };
    void update();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void update();
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [locationState.visible, statusTick, readSources]);
  useEffect(() => {
    if (!locationState.id) return;
    const abort = new AbortController();
    request("files", { id: locationState.id }, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted)
          setManifest((previous) => {
            // A content-only index update must not reset folder expansion or tree scroll.
            if (
              previous.id === locationState.id &&
              previous.entries.length === result.files.length &&
              previous.entries.every((entry, index) => entry.path === result.files[index].path)
            )
              return previous;
            return {
              id: locationState.id,
              entries: result.files.map((item: { path: string }) => ({
                path: item.path,
                kind: "file" as const,
              })),
            };
          });
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(String(e));
      });
    return () => abort.abort();
  }, [locationState.id, source?.index?.revision, refresh]);
  useEffect(() => {
    const current = ++generation.current;
    if (!locationState.id || !locationState.file) return;
    const abort = new AbortController();
    request("read", { id: locationState.id, path: locationState.file }, abort.signal)
      .then((value) => {
        if (current !== generation.current || abort.signal.aborted) return;
        const read = localReadSchema.parse(value);
        const prior = retainedTabs.current.find((tab) => tab.file.path === read.path);
        const next = prior
          ? retainedTabs.current.map((tab) => (tab === prior ? { ...tab, file: read } : tab))
          : [...retainedTabs.current, { file: read }];
        // A full row gives up the notes that showed least recently and have no unsaved draft.
        const full = () =>
          next.length > TAB_LIMIT || next.reduce((sum, tab) => sum + tab.file.size, 0) > TAB_BYTES;
        const age = (path: string) => {
          const place = recent.current.indexOf(path);
          return place < 0 ? Infinity : place;
        };
        const spare = (tab: VaultTab) =>
          tab.file.path !== read.path &&
          !drafts.get(tab.file.path)?.dirty &&
          !drafts.get(tab.file.path)?.saving;
        while (full()) {
          const index = next.reduce(
            (oldest, tab, place) =>
              spare(tab) && (oldest < 0 || age(tab.file.path) > age(next[oldest]!.file.path))
                ? place
                : oldest,
            -1,
          );
          if (index < 0)
            throw new Error(
              "Save or discard a draft before opening more (24 files / 32 MiB limit).",
            );
          next.splice(index, 1);
        }
        setError("");
        setFile(read);
        updateTabs(next);
      })
      .catch((e) => {
        if (current === generation.current && !abort.signal.aborted) setError(String(e));
      });
    return () => abort.abort();
  }, [locationState.id, locationState.file, source?.index?.revision, refresh, drafts, updateTabs]);
  useEffect(() => {
    if (!locationState.id || !locationState.file) return;
    const abort = new AbortController();
    request("backlinks", { id: locationState.id, path: locationState.file }, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted)
          setBacklinks({
            key: `${locationState.id}:${locationState.file}`,
            links: result.backlinks,
          });
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(String(e));
      });
    return () => abort.abort();
  }, [locationState.id, locationState.file, source?.index?.revision]);
  useEffect(() => {
    if (!locationState.visible) return;
    let active = true;
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "o" && !event.shiftKey && locationState.id) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setThemes(false);
          setCommandsOpen(false);
          setPickerOpen((value) => !value);
        } else if (key === "k" && !event.shiftKey) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setThemes(false);
          setPickerOpen(false);
          setCommandsOpen((value) => !value);
        }
      } else if (
        event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !visibleElement('[role="dialog"]')
      ) {
        if (event.code === "KeyW" && currentFile) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeTabs(
            event.shiftKey
              ? retainedTabs.current
                  .filter((tab) => tab.file.vault?.id === locationState.id)
                  .map((tab) => tab.file.path)
              : [currentFile.path],
          );
        }
      }
    };
    const follow = (event: Event) => {
      const detail = (event as CustomEvent<{ href: string; syntax: string }>).detail;
      request("resolve", { id: locationState.id, path: locationState.file, ...detail })
        .then(async (target) => {
          if (!active) return;
          let at: number | undefined;
          if (target.fragment) {
            const read = await request("read", { id: locationState.id, path: target.path });
            const heading = String(read.text ?? "")
              .split("\n")
              .findIndex(
                (text) =>
                  /^#{1,6}\s+/.test(text) &&
                  text
                    .replace(/^#{1,6}\s+/, "")
                    .trim()
                    .toLowerCase() === decodeURIComponent(target.fragment).toLowerCase(),
              );
            if (heading >= 0) at = heading + 1;
          }
          if (active) open(target.path, at);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("med-vault-navigate", follow);
    return () => {
      active = false;
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("med-vault-navigate", follow);
    };
  }, [locationState.visible, locationState.id, locationState.file, currentFile, open, closeTabs]);
  const previewReader = useMemo(
    () => ({
      scope: `vault:${locationState.id}`,
      async read(path: string, signal: AbortSignal) {
        return localReadSchema.parse(await request("read", { id: locationState.id, path }, signal));
      },
    }),
    [locationState.id],
  );
  const refreshFiles = () => {
    setRefresh((value) => value + 1);
    void request("index", { source: locationState.id }).catch((e) => setError(String(e)));
  };
  const commands: ReviewCommand[] = [
    {
      id: "find-file",
      icon: "file",
      group: "Go to",
      label: "Find file",
      keywords: "in this workspace",
      shortcut: "⌘ O",
      disabled: !locationState.id,
      managesFocus: true,
      run: () => setPickerOpen(true),
    },
    {
      id: "browse-files",
      icon: "fileTree",
      group: "View",
      label: sidebar ? "Hide files sidebar" : "Show files sidebar",
      disabled: !locationState.id,
      run: () => setSidebar((value) => !value),
    },
    {
      id: "theme",
      icon: "theme",
      group: "View",
      managesFocus: true,
      label: "Change theme",
      run: () => setThemes(true),
    },
    ...settingsCommands(),
    {
      id: "preview",
      icon: "read",
      group: "Editor",
      label: "Read or edit the note's source",
      shortcut: "⌘⇧V",
      disabled: !currentFile || !/\.(md|markdown|mdown|mkd)$/i.test(currentFile.path),
      run: () =>
        surface.current
          ?.querySelector<HTMLButtonElement>("[data-markdown-preview-toggle]")
          ?.click(),
    },
    {
      id: "close-file",
      icon: "close",
      group: "Editor",
      label: "Close current file",
      shortcut: "⌥ W",
      disabled: !currentFile,
      run: () => currentFile && closeTabs([currentFile.path]),
    },
    {
      id: "close-files",
      icon: "close",
      group: "Editor",
      label: "Close all files",
      keywords: "in this workspace",
      shortcut: "⌥ ⇧ W",
      disabled: !currentTabs.length,
      run: () => closeTabs(currentTabs.map((tab) => tab.file.path)),
    },
    {
      id: "close-others",
      icon: "close",
      group: "Editor",
      label: "Close other files",
      keywords: "in this workspace",
      disabled: !currentFile || currentTabs.length < 2,
      run: () =>
        closeTabs(
          currentTabs
            .filter((tab) => tab.file.path !== currentFile?.path)
            .map((tab) => tab.file.path),
        ),
    },
    {
      id: "copy-link",
      icon: "copy",
      group: "Editor",
      label: "Copy link to current file",
      disabled: !currentFile,
      run: () => {
        void navigator.clipboard
          .writeText(location.href)
          .catch(() => setError("Could not copy the link."));
      },
    },
    {
      id: "refresh",
      icon: "refresh",
      group: "View",
      label: "Refresh files",
      disabled: !locationState.id,
      run: refreshFiles,
    },
    {
      id: "sources",
      icon: "repository",
      group: "Go to",
      label: "Open registered sources",
      run: () => navigate("/sources"),
    },
    {
      id: "add-sources",
      icon: "plus",
      group: "Go to",
      label: "Add sources…",
      keywords: "set up med find repositories vaults folders",
      // Sources gives its Found section the focus.
      managesFocus: true,
      run: findSources,
    },
    {
      id: "repositories",
      icon: "repository",
      group: "Go to",
      label: "Go to repositories",
      run: () => {
        location.assign("/");
      },
    },
    {
      id: "local-files",
      icon: "file",
      group: "Go to",
      label: "Open standalone files",
      run: () => {
        location.assign("/files");
      },
    },
  ];
  const review = reviewMounted && (
    <div
      inert={locationState.visible}
      // Hidden, but laid out: threads that load beneath measure themselves.
      style={{
        height: "100%",
        ...(locationState.visible && {
          position: "fixed",
          inset: 0,
          visibility: "hidden",
          pointerEvents: "none",
        }),
      }}
    >
      {children}
    </div>
  );
  const notice = (
    <p className="med-vault-notice" role="alert">
      {error}
    </p>
  );
  // The same fragment in both states, so the review keeps its place.
  if (!locationState.visible) return <>{review}</>;
  return (
    <>
      {review}
      <div className="med-vault" data-standalone-files>
        {error && locationState.id && notice}
        {locationState.usage ? (
          <UsagePage />
        ) : locationState.dashboards ? (
          <DashboardsPage />
        ) : locationState.pulls ? (
          <PullRequestsPage
            load={readPullInbox}
            agents={pullAgents?.filter((agent) => agent.available)}
            onOpenPull={(url, agent) =>
              window.dispatchEvent(
                new CustomEvent<OpenPull>(OPEN_PULL_EVENT, { detail: { url, agent } }),
              )
            }
          />
        ) : locationState.settings ? (
          <SettingsPage
            section={locationState.settings === "appearance" ? undefined : locationState.settings}
            onSources={() => navigate("/sources")}
          />
        ) : !locationState.id ? (
          <SourcesPage
            sources={sources}
            home={home}
            loaded={sourcesLoaded}
            notice={error && notice}
            onOpenVault={(id) => navigate(`/vault/${id}`)}
            onRequest={async (action, body) => {
              await request(action, body);
              setStatusTick((value) => value + 1);
            }}
            onRefresh={readSources}
          />
        ) : (
          // The review's frame: workspaces and files on the left at the same
          // width and height, so switching workspaces moves nothing.
          <div className="med-vault-layout">
            {sidebar && (
              <aside
                className="med-vault-sidebar"
                aria-label="Workspace files"
                style={{ width: sidebarWidth }}
              >
                <RepositoryFiles
                  key={locationState.id}
                  label="Vault files"
                  sourceLabel={source?.name}
                  entries={entries}
                  loading={false}
                  error={null}
                  truncated={false}
                  selectedPath={locationState.file || null}
                  onOpen={(path) => open(path)}
                  onRefresh={refreshFiles}
                />
                {locationState.file && (
                  <details className="med-vault-backlinks" open>
                    <summary>
                      Backlinks <span>{backlinks.length}</span>
                    </summary>
                    <section aria-label="Backlinks">
                      {source?.index?.error && <p>{source.index.error}</p>}
                      {backlinks.length === 0 && !source?.index?.error && (
                        <p>No notes link here.</p>
                      )}
                      {backlinks.map((link, i) => (
                        <button
                          key={`${link.source}:${link.line}:${i}`}
                          {...stylex.props(ui.button)}
                          onClick={() => open(link.source, link.line)}
                          title={link.source}
                        >
                          <Icon name="file" size={13} />
                          <span>{link.source}</span>
                          <small>:{link.line}</small>
                        </button>
                      ))}
                    </section>
                  </details>
                )}
              </aside>
            )}
            {sidebar && (
              <div
                className="med-vault-resizer"
                role="separator"
                aria-label="Resize vault files"
                aria-orientation="vertical"
                aria-valuemin={220}
                aria-valuemax={520}
                aria-valuenow={sidebarWidth}
                tabIndex={0}
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const left = e.currentTarget.previousElementSibling?.getBoundingClientRect().left;
                  setSidebarWidth(Math.max(220, Math.min(520, e.clientX - (left ?? 0))));
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                    e.preventDefault();
                    setSidebarWidth((value) =>
                      Math.max(220, Math.min(520, value + (e.key === "ArrowLeft" ? -16 : 16))),
                    );
                  }
                }}
              />
            )}
            <main className="med-vault-main">
              <div
                id="vault-file-panel"
                ref={surface}
                className="med-vault-surface"
                role="tabpanel"
                aria-label={currentFile ? `File ${locationState.file}` : "Files"}
              >
                {currentFile ? (
                  <FullFileView
                    key={currentFile.path}
                    file={currentFile}
                    path={currentFile.vault?.path}
                    loading={false}
                    error={null}
                    vimEnabled
                    line={line}
                    sourceLabel={source?.name ?? "Vault"}
                    onClose={() => closeTabs([currentFile.path])}
                    onRefresh={() => setRefresh((value) => value + 1)}
                    editor={{
                      drafts,
                      key: currentFile.path,
                      write: async (current, text) => {
                        const next = await api.json("/api/local-files/write", localReadSchema, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            path: current.path,
                            expectedIdentity: current.identity,
                            text,
                          }),
                        });
                        const result = { ...next, vault: currentFile.vault };
                        setError("");
                        // Saving an inactive file must not replace the selected editor.
                        if (route().id === result.vault?.id && route().file === result.vault?.path)
                          setFile(result);
                        updateTabs(
                          retainedTabs.current.map((tab) =>
                            tab.file.path === result.path ? { ...tab, file: result } : tab,
                          ),
                        );
                        return result;
                      },
                    }}
                  />
                ) : (
                  <div className="med-vault-empty">
                    <button {...stylex.props(ui.button)} onClick={() => setPickerOpen(true)}>
                      Find file… <span>⌘O</span>
                    </button>
                  </div>
                )}
              </div>
              {/* The tabs and the window's tools sit under the file. */}
              <FileViewTabs
                showChanges={false}
                // As on the Files page: the tree's button first, the window's tools last.
                leading={
                  <ToolButton
                    label={sidebar ? "Hide files" : "Show files"}
                    icon="folder"
                    aria-label="Toggle files sidebar"
                    aria-pressed={sidebar}
                    onClick={() => setSidebar((value) => !value)}
                  />
                }
                trailing={
                  <ToolButton
                    label="Commands"
                    shortcut="⌘ K"
                    icon="search"
                    aria-label="Open command palette"
                    onClick={() => setCommandsOpen(true)}
                  />
                }
                tabs={currentTabs.map((tab) => ({
                  id: tab.file.path,
                  path: tab.file.vault!.path,
                  dirty: drafts.get(tab.file.path)?.dirty,
                }))}
                active={currentFile?.path ?? ""}
                panelId="vault-file-panel"
                onSelect={(id) => {
                  const tab = currentTabs.find((t) => t.file.path === id);
                  if (tab) open(tab.file.vault!.path);
                }}
                onClose={(id) => closeTabs([id])}
                onCloseOthers={(id) =>
                  closeTabs(
                    currentTabs.map((tab) => tab.file.path).filter((path) => path !== id),
                    id,
                  )
                }
                onCloseAll={() => closeTabs(currentTabs.map((tab) => tab.file.path))}
              />
            </main>
          </div>
        )}
        <CommandDialog
          open={commandsOpen}
          onOpenChange={setCommandsOpen}
          enablePalettes
          commands={commands}
        />
        <FilePicker
          key={locationState.id}
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          entries={entries}
          loading={false}
          error={null}
          sourceLabel={source?.name ?? "Vault"}
          onOpen={(path, at) => open(path, at)}
          previewReader={previewReader}
          sourceRevision={source?.index?.revision ?? 0}
          openPaths={currentTabs.map((tab) => tab.file.vault!.path)}
        />
        <ThemePicker open={themes} onOpenChange={setThemes} />
      </div>
    </>
  );
}
