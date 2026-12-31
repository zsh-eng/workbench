import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { ChevronLeft, Download, Maximize2, Minimize2, Plus, X } from "lucide-react";
import { More } from "@workbench/workspace-icons";
import type { Mark, Paper } from "../model";
import { usePapers } from "../context";
import { Delayed, IconButton, Menu, usePreference, download } from "../ui";
import { message } from "../library";
import { Session, openDraft, type Status } from "./session";
import { blocks, insertBlock, insertQuote } from "./commands";
import { NoteBody } from "./NoteBody";
import { HighlightPicker } from "./HighlightPicker";
import { raster } from "./attachments";
import type { Target } from "./drafts";
import "../reader/reader.css";
import "./notes.css";
import "./editor.css";

interface Props {
  target: Target;
  paper: Paper;
  wide: boolean;
  hidden?: boolean;
  reveal?: () => void;
  expand?: (value: boolean) => void;
  insertion?: { mark: Mark; append: boolean };
  finish: (noteId?: string) => void;
}
export default function Desk({
  target,
  paper,
  insertion,
  wide,
  hidden,
  reveal,
  expand,
  finish,
}: Props) {
  const { library, data } = usePapers();
  const issue = data.noteIssues.get(target.id);
  const parent = useRef<HTMLDivElement>(null);
  const [session, activate] = useState<Session>();
  const [status, report] = useState<Status>("Draft");
  const [error, fail] = useState("");
  const [notice, inform] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => inform(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [blank, empty] = useState(false);
  const [mode, modeLabel] = useState("");
  const [words, count] = useState(0);
  const [picking, pick] = useState(false);
  const picture = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string>();
  const [vim, setVim] = usePreference("editor:vim", "off", ["on", "off"] as const);
  const [format, setFormat] = usePreference("editor:view", "live", ["live", "source"] as const);
  const [options] = useState(() => ({ source: format === "source", vim: vim === "on" }));
  const done = useRef(finish);
  useLayoutEffect(() => {
    done.current = finish;
  }, [finish]);
  const previous = useRef<Props["insertion"]>(undefined);
  useEffect(() => {
    let active = true,
      mounted: Session | undefined;
    void openDraft(library, target, paper.id)
      .then((writing) => {
        if (!active) {
          writing.dispose();
          return;
        }
        mounted = new Session(parent.current!, library, writing, target, paper.id, options, {
          mode: modeLabel,
          status: report,
          words: count,
          blank: empty,
          preview: setPreview,
          pick: () => pick(true),
          error: fail,
          notice: inform,
          finish: (id) => done.current(id),
        });
        activate(mounted);
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
      mounted?.destroy();
    };
  }, [library, paper.id, target, options]);

  const editor = session?.editor;
  const view = editor?.view;
  const selected = useRef<Mark>(undefined);
  const wasPicking = useRef(false);
  useLayoutEffect(() => {
    const dismissed = wasPicking.current && !picking;
    wasPicking.current = picking;
    if (!dismissed || !view) return;
    // Only move the caret after the native modal has released the editor.
    // A focused but still inert editor can drop the first keystroke.
    const mark = selected.current;
    selected.current = undefined;
    view.focus();
    if (!mark) return;
    const name =
      paper.id === mark.paperId ? undefined : data.papers.find((p) => p.id === mark.paperId)?.title;
    insertQuote(view, mark, data.editions.find((e) => e.id === mark.editionId)?.pdf, {
      title: name,
    });
  }, [view, picking, paper.id, data.editions, data.papers]);
  const reading = preview !== undefined;
  const previewPanel = useRef<HTMLDivElement>(null);
  // Hiding the sidebar keeps this session and CodeMirror's selection,
  // history and Vim mode alive. Never strand a save error behind the paper.
  useLayoutEffect(() => {
    if (hidden && error) reveal?.();
  }, [hidden, error, reveal]);
  useLayoutEffect(() => {
    if (hidden) return;
    if (reading) previewPanel.current?.focus({ preventScroll: true });
    else {
      view?.requestMeasure();
      view?.focus();
    }
  }, [hidden, reading, view]);
  function togglePreview() {
    if (!session || !view) return;
    session.showPreview(!reading);
  }
  useEffect(() => {
    if (!session || !insertion || insertion === previous.current) return;
    previous.current = insertion;
    session.showPreview(false);
    insertQuote(
      session.editor.view,
      insertion.mark,
      data.editions.find((e) => e.id === insertion.mark.editionId)?.pdf,
      { append: insertion.append || reading },
    );
  }, [insertion, session, data.editions, reading]);
  function close() {
    if (!session) return finish();
    session.close();
  }
  return (
    <aside
      className={"writing-desk" + (wide ? " expanded" : "") + (reading ? " previewing" : "")}
      aria-label="Note editor"
      hidden={hidden}
      onKeyDownCapture={(e) => {
        if (picking || e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey)) return;
        const key = e.key.toLowerCase();
        if (key === "e") {
          e.preventDefault();
          togglePreview();
        }
        if (expand && key === "enter" && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          expand(!wide);
        }
        if ((key === "s" || key === "enter") && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          session?.save(key === "enter");
        }
      }}
    >
      <div className="write-bar">
        <button
          className="write-back"
          aria-label={blank ? "Cancel" : "Close note"}
          title={blank ? "Close without saving empty text" : "Save and close"}
          onClick={close}
        >
          {target.notebook ? <X /> : <ChevronLeft />}
          <span>
            {target.draft
              ? "Recovered draft"
              : target.notebook
                ? "New note"
                : wide
                  ? paper.title
                  : "Notes"}
          </span>
        </button>
        <div className="write-buttons">
          {!reading && (
            <Menu label="Insert block" trigger={<Plus />}>
              {!!data.marks.length && (
                <button disabled={!view} onClick={() => pick(true)}>
                  From highlights…
                </button>
              )}
              <button disabled={!view} onClick={() => picture.current?.click()}>
                Image…
              </button>
              {blocks.map(([label], index) => (
                <button
                  key={label}
                  onClick={() => {
                    if (view) insertBlock(view, index);
                  }}
                >
                  {label}
                </button>
              ))}
            </Menu>
          )}
          {reading && (
            <button
              className="quiet"
              onClick={togglePreview}
              aria-label="Return to writing"
              title="Return to writing (⌘E)"
            >
              Edit
            </button>
          )}
          <Menu label="Editor options" trigger={<More />}>
            {!reading && (
              <button disabled={!session} onClick={togglePreview} aria-label="Preview note">
                Preview <kbd>⌘E</kbd>
              </button>
            )}
            {expand && (
              <button
                className="expand-editor"
                aria-label={wide ? "Write beside paper" : "Expand editor"}
                onClick={() => {
                  expand(!wide);
                  if (!reading) view?.focus();
                }}
              >
                {wide ? <Minimize2 /> : <Maximize2 />}
                {wide ? "Write beside paper" : "Expand editor"} <kbd>⇧⌘↵</kbd>
              </button>
            )}
            {!reading && (
              <button
                aria-label="Source mode"
                aria-pressed={format === "source"}
                onClick={() => {
                  const source = format !== "source";
                  setFormat(source ? "source" : "live");
                  editor?.source(source);
                  view?.focus();
                }}
              >
                {format === "source" ? "Show live preview" : "Show Markdown source"}
              </button>
            )}
            <hr />
            <button
              aria-label="Download Markdown"
              disabled={!view}
              onClick={() => {
                if (view)
                  download(
                    new Blob([view.state.doc.toString()], { type: "text/markdown" }),
                    "Note " + target.id + ".md",
                  );
              }}
            >
              <Download />
              Download Markdown
            </button>
          </Menu>
          <button
            className="write-done"
            aria-label="Save note"
            title="Save note and close (⌘↵)"
            disabled={!session || blank}
            onClick={() => session?.save(true)}
          >
            Done
          </button>
        </div>
      </div>
      {notice && !issue && !error && (
        <div role="status" className="image-notice">
          <span>{notice}</span>
          <IconButton label="Dismiss message" onClick={() => inform("")}>
            <X />
          </IconButton>
        </div>
      )}
      {issue && !error && (
        <div role="status" className="desk-error">
          {issue}
        </div>
      )}
      {error && (
        <div className="desk-error" role="alert">
          {error}
          {session?.attachments().map(({ id, name, blob }) => (
            <button
              key={id}
              className="secondary"
              onClick={() => download(blob, id + "." + blob.type.slice(6))}
            >
              <Download /> <span>Download {name}</span>
            </button>
          ))}
          {session && (
            <button className="secondary" onClick={() => session.keepDraft()}>
              Keep draft and close
            </button>
          )}
        </div>
      )}
      <input
        type="file"
        hidden
        ref={picture}
        multiple
        accept={raster.join(",")}
        aria-label="Add note images"
        onChange={(event) => {
          session?.addImages([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <div className="writing-space" hidden={reading} ref={parent}>
        {!session && !error && (
          <Delayed>
            <span role="status">Opening editor…</span>
          </Delayed>
        )}
      </div>
      {reading && (
        <div
          className="writing-preview"
          ref={previewPanel}
          aria-label="Note preview"
          role="region"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              togglePreview();
            }
          }}
          tabIndex={0}
        >
          <div>
            <NoteBody source={preview} paperId={paper.id} drafts={session?.images} />
          </div>
        </div>
      )}
      <div className="write-bottom">
        {!reading && (
          <button
            className="vim-toggle"
            title={vim === "on" ? "Turn off Vim" : "Turn on Vim"}
            aria-label="Vim mode"
            aria-pressed={vim === "on"}
            onClick={() => {
              const enabled = vim !== "on";
              setVim(enabled ? "on" : "off");
              editor?.vim(enabled);
              view?.focus();
            }}
          >
            {mode && vim === "on" ? <span className="mode">{mode}</span> : "Vim"}
          </button>
        )}
        {!reading && format === "source" && <span className="source-tag">Source</span>}
        <span
          className="write-status"
          title="Drafts stay on this device. Notes save after a short pause."
          role="status"
        >
          {status === "Draft" && blank ? "" : status}
        </span>
        {words > 0 && (
          <span className="word-count">
            {words.toLocaleString()} {words === 1 ? "word" : "words"}
          </span>
        )}
      </div>
      {picking && view && (
        <HighlightPicker
          paperId={paper.id}
          close={() => pick(false)}
          choose={(mark) => {
            selected.current = mark;
            pick(false);
          }}
        />
      )}
    </aside>
  );
}
