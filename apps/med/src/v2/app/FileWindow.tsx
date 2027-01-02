import type { ReadingPosition } from "@/web/data/reading-position";
import { isMarkdownPath, isBrowseFile, type FileRead } from "@/shared/local-file";
import { SymbolPicker } from "@/web/components/SymbolPicker";
import { useViewSetting, viewSettings } from "@/web/data/view-settings";
import type { FileNavigationCommand } from "@/web/data/use-file-vim";
import * as stylex from "@stylexjs/stylex";
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { FilePicker } from "@/web/components/FilePicker";
import { FullFileView, type BeginFileSymbolPreview } from "@/web/components/FullFileView";
import { useBrowseFiles, type Vault, createBrowseApi } from "@/web/data/browse";
import { browserFetch } from "@/web/data/live";
import { readBrowserToken } from "@/web/data/auth";
import { checkoutNameFor } from "@/web/data/checkout-names";
import { usePickerPreview } from "@/web/data/picker-preview";
import {
  useFileRepositories,
  type PickerSession,
  type ReadingFile,
  type SymbolScope,
} from "@/v2/app/use-file-window";
import { useWindowEvent } from "@/v2/effects/use-event";
import { composing } from "@/v2/effects/keyboard";
import { focusWhenShown } from "@/v2/effects/focus";
import { primaryKey } from "@/v2/theme/keys";

import { relativeFileLink } from "@/web/markdown/file-link";
import { createWindowDrafts, createEditorDrafts } from "@/web/data/editor-drafts";
let edits: ReturnType<typeof createEditorDrafts> | undefined;
function fileDrafts() {
  return (edits ??= createEditorDrafts(createWindowDrafts(), "repository-links"));
}
const LiveMarkdown = lazy(() => import("@/web/components/LiveMarkdown"));
type Api = ReturnType<typeof createBrowseApi>;

interface FileWindowProps {
  picker: PickerSession | null;
  symbols: SymbolScope | null;
  file?: ReadingFile & { revision: number };
  activeFile?: ReadingFile;
  place?: ReadingPosition;
  vaults: readonly Vault[];
  onOpen: (file: ReadingFile) => void;
  onClose: () => void;
  onCancel: () => void;
}

export default function FileWindow(props: FileWindowProps) {
  const [api] = useState(() => createBrowseApi(browserFetch, readBrowserToken()));
  return (
    <>
      {props.file ? (
        <FileReader key={props.file.revision} {...props} api={api} file={props.file} />
      ) : (
        props.symbols && <FindSymbols {...props} api={api} symbols={props.symbols} />
      )}
      {props.picker && (
        <FindFile
          {...props}
          file={props.file ?? (props.activeFile && { ...props.activeFile, revision: 0 })}
          picker={props.picker}
          api={api}
        />
      )}
    </>
  );
}

function FindFile({
  picker,
  api,
  vaults,
  onOpen,
  onCancel,
  file,
}: FileWindowProps & { picker: PickerSession; api: Api }) {
  const { open, resume, revision, picker: scope } = picker;
  const repos = useFileRepositories(open);
  const source = scope.source ?? null;
  const list = useBrowseFiles(source, open && !!source, revision, { api });
  const name = scope.label ?? "Sources";
  const here = file?.source.kind !== "vault" && file?.source.repo === source?.repo;
  return (
    <FilePicker
      open={open}
      resume={resume}
      sourceRevision={revision}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      source={source}
      sourceLabel={source?.kind === "commit" ? name + " · " + source.oid.slice(0, 8) : name}
      entries={list.entries}
      loading={list.loading}
      error={list.error}
      repositories={repos}
      vaults={vaults}
      api={api}
      openPaths={file && here ? [file.path] : undefined}
      initialMode={scope.mode}
      onOpen={(path, line, selected = source ?? undefined, label) => {
        if (!selected) return;
        onOpen({
          path,
          line,
          source: selected,
          label:
            label ??
            (selected.kind === "vault" || selected.repo === source?.repo
              ? name
              : checkoutNameFor(repos ?? [], selected.repo)),
        });
      }}
    />
  );
}

function FindSymbols({
  symbols,
  api,
  current,
  preview,
  onOpen,
  onCancel,
}: Pick<FileWindowProps, "onOpen" | "onCancel"> & {
  symbols: SymbolScope;
  api: Api;
  current?: FileRead | null;
  preview?: BeginFileSymbolPreview;
}) {
  const [project, setProject] = useState<SymbolScope>();
  const shown = preview && current?.kind === "text" && isBrowseFile(current) ? current : null;
  return (
    <SymbolPicker
      open={symbols.open}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      mode={shown && project !== symbols ? "file" : "project"}
      onModeChange={
        shown ? (mode) => setProject(mode === "project" ? symbols : undefined) : undefined
      }
      source={symbols.source}
      sourceLabel={symbols.label}
      path={shown?.path}
      identity={shown?.identity}
      currentFile={shown}
      beginFilePreview={preview}
      api={api}
      onOpen={(path, line, source) => onOpen({ path, line, source, label: symbols.label })}
    />
  );
}

function FileReader({
  onClose,
  place,
  file,
  api,
  symbols,
  onOpen,
  onCancel,
}: FileWindowProps & { file: ReadingFile; api: Api }) {
  const [preview, setPreview] = useState<BeginFileSymbolPreview>();
  const onSymbolPreviewReady = useCallback((begin: BeginFileSymbolPreview | null) => {
    setPreview(() => begin ?? undefined);
  }, []);
  const { path, line, source, label } = file;
  const [revision, refresh] = useState(0);
  const vault = useMemo(
    () =>
      source.kind === "vault"
        ? {
            scope: "vault:" + source.id,
            read: (path: string, signal: AbortSignal) => api.readVault(source.id, path, signal),
          }
        : undefined,
    [api, source],
  );
  const result = usePickerPreview(
    api,
    source.kind === "vault" ? null : source,
    path,
    revision,
    vault,
  );
  const vimEnabled = useViewSetting(viewSettings.vim) === "on";
  const navigation = useRef<FileNavigationCommand | null>(null);
  const onNavigationReady = useCallback((command: FileNavigationCommand | null) => {
    navigation.current = command;
  }, []);
  const find = useRef<(() => void) | null>(null);
  const onFindReady = useCallback((open: (() => void) | null) => {
    find.current = open;
    if (
      open &&
      (document.activeElement === document.body ||
        document.activeElement?.matches('[data-slot="file-reader"]'))
    )
      document
        .querySelector<HTMLElement>('[data-slot="file-reader"] .med-md-scroll')
        ?.focus({ preventScroll: true });
  }, []);
  useWindowEvent(
    "keydown",
    (event) => {
      if (
        (place &&
          !document.activeElement?.closest('[data-slot="file-reader"]') &&
          document.querySelector("main")?.checkVisibility()) ||
        (!find.current && (!navigation.current || result.file?.kind !== "text")) ||
        event.defaultPrevented ||
        !primaryKey(event) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "f" ||
        composing(event) ||
        !document.querySelector('[data-slot="file-reader"]')?.checkVisibility() ||
        document.querySelector('[role="dialog"], [role="menu"]')
      )
        return;
      event.preventDefault();
      if (find.current) find.current();
      else navigation.current?.("/");
    },
    { capture: true },
  );
  return (
    <section
      ref={place ? focusWorkspaceFile : focusWhenShown}
      tabIndex={-1}
      data-slot="file-reader"
      aria-label={path}
      {...stylex.props(styles.reader)}
    >
      {result.file?.kind === "text" && isMarkdownPath(path) ? (
        <Suspense fallback={null}>
          <LiveMarkdown
            file={result.file}
            place={place}
            line={line}
            close={onClose}
            follow={(target, syntax) => {
              if (source.kind === "vault") {
                void api
                  .followVaultLink(source.id, path, { href: target, syntax })
                  .then((next) => onOpen({ ...next, source, label }))
                  .catch(() => {});
                return;
              }
              onOpen({ ...relativeFileLink(path, target), source, label });
            }}
          />
        </Suspense>
      ) : (
        <FullFileView
          embedded
          {...result}
          onClose={onClose}
          editor={
            file.edit && source.kind === "worktree"
              ? {
                  key: JSON.stringify([source.repo, path]),
                  drafts: fileDrafts(),
                  autoEdit: true,
                  write: (before, text) => api.write(source, path, before.identity, text),
                }
              : undefined
          }
          path={path}
          initialScrollTop={place?.top}
          onScrollPosition={(top) => {
            place?.remember(top);
          }}
          line={place?.top === undefined ? line : undefined}
          endLine={file.endLine}
          sourceLabel={label}
          onOpenFile={(next, where) => onOpen({ source, label, path: next, line: where })}
          vimEnabled={vimEnabled}
          onNavigationReady={onNavigationReady}
          onSymbolPreviewReady={onSymbolPreviewReady}
          onFindReady={onFindReady}
          onRefresh={() => refresh((r) => r + 1)}
        />
      )}
      {symbols && (
        <FindSymbols
          api={api}
          symbols={symbols}
          current={result.file}
          preview={preview}
          onOpen={onOpen}
          onCancel={onCancel}
        />
      )}
    </section>
  );
}

const styles = stylex.create({
  reader: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    minHeight: 0,
    minWidth: 0,
    outlineStyle: "none",
  },
});

function focusWorkspaceFile(node: HTMLElement | null) {
  if (!document.activeElement?.closest('[role="tablist"]')) node?.focus({ preventScroll: true });
}
