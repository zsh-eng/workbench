import { openMedLink } from "@/v2/behaviors/med-link";
import type { ReadingPosition } from "@/web/data/reading-position";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "../themes";
import { MermaidDiagram } from "./DiagramBlock";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState, Prec, Transaction } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { search, searchKeymap, openSearchPanel } from "@codemirror/search";
import { editorSelection, getCM, vimEditing, watchVim } from "@workbench/markdown-editor";
import { livePreview, type LiveApi } from "@workbench/markdown-live/live";
import { markdownInput, markdownSupport } from "@workbench/markdown-live/markdown";
import { theme } from "@workbench/markdown-live/theme";
import {
  isMarkdownPath,
  type FileRead,
  type FileWrite,
  type LocalRead,
} from "../../shared/local-file";
import { createBrowseApi } from "../data/browse";
import { browserFetch } from "../data/live";
import { readBrowserToken } from "../data/auth";
import { actions } from "../data/vim-actions";
import { markdownBuffer } from "../data/markdown-buffer";
import { markdownImageUrl } from "../markdown/images";
import { useViewSetting, viewSettings } from "../data/view-settings";
import "./LiveMarkdown.css";

interface Props {
  place?: ReadingPosition;
  file: FileRead;
  line?: number;
  write?: FileWrite;
  follow?: (target: string, syntax: "wiki" | "markdown") => void;
  close?: () => void;
  onComments?: () => void;
}
function createAdapter(file: FileRead) {
  const api = createBrowseApi(browserFetch, readBrowserToken());
  const vault = "vault" in file ? file.vault : undefined;
  const write: FileWrite = async (before, text) => {
    if (before.source.kind === "worktree")
      return api.write(before.source, before.path, before.identity, text);
    if (before.source.kind === "local") return api.writeVault(before as LocalRead, text);
    throw Error("This copy is read only.");
  };
  const content: Omit<LiveApi, "follow"> = {
    async search(query) {
      if (!vault) return [];
      return (await api.vaultFiles(vault.id))
        .filter((path) => isMarkdownPath(path) && path.toLowerCase().includes(query.toLowerCase()))
        .slice(0, 30)
        .map((path) => ({
          path,
          name: path
            .split("/")
            .at(-1)!
            .replace(/\.[^.]+$/, ""),
        }));
    },
    async embed(target, syntax) {
      if (vault && (isMarkdownPath(target) || !target.includes("."))) {
        const link = await api.followVaultLink(vault.id, vault.path, { href: target, syntax });
        if (!isMarkdownPath(link.path)) return;
        const note = await api.readVault(vault.id, link.path);
        return { name: target, text: note.text ?? "" };
      }
      const raw =
        vault && syntax === "wiki" ? "med-vault:wiki:" + encodeURIComponent(target) : target;
      const url = markdownImageUrl(raw, file.source, file.path, !!vault);
      if (!url?.startsWith("/api/")) return;
      return {
        name: target,
        type: "",
        digest: url,
        load: async () => {
          const response = await browserFetch(url);
          if (!response.ok) throw Error("Image unavailable");
          return response.blob();
        },
      };
    },
  };
  return { content, write };
}

export default function LiveMarkdown(props: Props) {
  const { file, line, place } = props;
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState("");
  const [notice, setNotice] = useState("");
  const [figures, setFigures] = useState<{ id: number; body: HTMLElement; code: string }[]>([]);
  const next = useRef(0);
  const appearance = useTheme().active.appearance;
  const [problem, setProblem] = useState("");
  const [dirty, setDirty] = useState(false);
  const [adapter] = useState(() => createAdapter(file));
  const [buffer] = useState(() => markdownBuffer(file, props.write ?? adapter.write));
  const handlers = useRef(props);
  const editable =
    file.source.kind !== "commit" &&
    file.source.kind !== "drop" &&
    !file.truncated &&
    file.size <= 1024 * 1024;
  const vim =
    useViewSetting(viewSettings.vim) === "on" &&
    editable &&
    !matchMedia("(pointer: coarse)").matches;
  useLayoutEffect(() => {
    handlers.current = props;
  }, [props]);
  useLayoutEffect(() => {
    buffer.observe(file);
  }, [buffer, file]);
  useLayoutEffect(() => {
    const parent = host.current!;
    const content: LiveApi = {
      ...adapter.content,
      diagram(body, code, signal) {
        const id = ++next.current;
        setFigures((items) => [...items, { id, body, code }]);
        signal.addEventListener(
          "abort",
          () => setFigures((items) => items.filter((item) => item.id !== id)),
          { once: true },
        );
      },
      follow(target, syntax, split) {
        if (!split && syntax === "markdown" && openMedLink(target)) return;
        if (/^https?:\/\//i.test(target)) {
          window.open(target, "_blank", "noopener,noreferrer");
          return;
        }
        try {
          handlers.current.follow?.(target, syntax);
        } catch (e) {
          setNotice(e instanceof Error ? e.message : "Could not open link.");
        }
      },
    };
    const save = () => void buffer.flush();
    let replacing = false;
    const state = EditorState.create({
      doc: buffer.text,
      extensions: [
        theme,
        EditorView.lineWrapping,
        EditorState.lineSeparator.of(buffer.text.includes("\r\n") ? "\r\n" : "\n"),
        EditorState.readOnly.of(!editable),
        EditorView.editable.of(editable),
        EditorView.contentAttributes.of({
          "aria-label": "Markdown note",
          "aria-readonly": String(!editable),
          tabindex: "0",
          spellcheck: "true",
        }),
        history(),
        search({ top: true }),
        markdownSupport,
        livePreview(content),
        vim ? Prec.highest(vimEditing()) : [],
        matchMedia("(pointer: coarse)").matches ? [] : editorSelection,
        editable ? markdownInput : [],
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              save();
              return true;
            },
          },
          ...historyKeymap,
          ...searchKeymap,
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (editable && update.docChanged && !replacing) buffer.edit(update.state.sliceDoc());
        }),
      ],
    });
    const view = new EditorView({ state, parent });
    const sync = () => {
      setDirty(buffer.dirty);
      setProblem(buffer.error);
      if (buffer.text === view.state.sliceDoc()) return;
      replacing = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: buffer.text },
          annotations: Transaction.addToHistory.of(false),
        });
      } finally {
        replacing = false;
      }
    };
    const off = buffer.subscribe(sync);
    sync();
    const cm = getCM(view);
    const leave = () =>
      void buffer.flush().then(() => {
        if (!buffer.dirty && parent.isConnected) handlers.current.close?.();
      });
    if (cm)
      actions.set(cm, {
        save,
        close: leave,
        saveAndClose: leave,
        definition: () => {},
        comment: () => {},
        hover: () => {},
        scroll: (y) =>
          view.dispatch({
            effects: EditorView.scrollIntoView(view.state.selection.main.head, { y }),
          }),
      });
    const unwatch = vim ? watchVim(view, setMode) : undefined;
    if (place?.anchor !== undefined) {
      const clamp = (n: number) => Math.max(0, Math.min(n, state.doc.length));
      view.dispatch({
        selection: { anchor: clamp(place.anchor), head: clamp(place.head ?? place.anchor) },
      });
      const top = place.top ?? 0;
      view.requestMeasure({
        read: () => top,
        write: (value) => {
          view.scrollDOM.scrollTop = value;
        },
      });
    } else if (line) {
      const pos = state.doc.line(Math.max(1, Math.min(line, state.doc.lines))).from;
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: "center" }),
      });
    }
    // Loading the editor may finish after the reader has moved on.
    const focus = document.activeElement;
    if (
      !matchMedia("(pointer: coarse)").matches &&
      (focus === document.body || focus?.matches('[data-slot="file-reader"]'))
    )
      view.focus();
    const keys = (event: KeyboardEvent) => {
      if (
        event.altKey &&
        event.code === "KeyW" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        parent.closest('[data-slot="file-reader"]') &&
        (!vim || parent.querySelector(".cm-vimMode"))
      ) {
        event.preventDefault();
        event.stopPropagation();
        leave();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "f" && key !== "s") return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "f") openSearchPanel(view);
      else save();
    };
    parent.addEventListener("keydown", keys, true);
    window.addEventListener("pagehide", save);
    return () => {
      parent.removeEventListener("keydown", keys, true);
      window.removeEventListener("pagehide", save);
      off();
      save();
      unwatch?.();
      if (cm) actions.delete(cm);
      if (place) {
        const { anchor, head } = view.state.selection.main;
        place.remember(view.scrollDOM.scrollTop, anchor, head);
      }
      view.destroy();
    };
  }, [adapter, buffer, editable, line, vim, place]);
  return (
    <div data-slot="live-markdown" className="med-live-note">
      {figures.map(({ id, body, code }) =>
        createPortal(
          <MermaidDiagram source={code} appearance={appearance} streaming={false} />,
          body,
          String(id),
        ),
      )}
      <div className="med-note-page" ref={host} />
      <div className="med-note-actions">
        {notice && (
          <button type="button" onClick={() => setNotice("")}>
            {notice}
          </button>
        )}
        {problem && (
          <span role="alert">
            {problem}{" "}
            {buffer.conflict ? (
              <>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(buffer.text);
                      setNotice("Draft copied");
                    } catch {
                      setNotice("Copy failed. Select the text to copy it manually.");
                    }
                  }}
                >
                  Copy draft
                </button>{" "}
                <button
                  onClick={() => {
                    if (
                      window.confirm(
                        "Discard your unsaved draft and reload Med to read the file on disk?",
                      )
                    ) {
                      buffer.discard();
                      window.location.reload();
                    }
                  }}
                >
                  Discard draft
                </button>
              </>
            ) : (
              <button onClick={() => void buffer.retry()}>Retry</button>
            )}
          </span>
        )}
        {props.onComments && (
          <button
            type="button"
            onClick={() => {
              void buffer.flush().then(() => {
                if (!buffer.dirty && host.current) handlers.current.onComments?.();
              });
            }}
          >
            Comments
          </button>
        )}
        <span className="med-note-mode">
          {!editable ? "Read only" : mode}
          {dirty && !problem ? " •" : ""}
        </span>
      </div>
    </div>
  );
}
