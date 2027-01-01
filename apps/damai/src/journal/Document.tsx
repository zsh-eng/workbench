import { createRef, PureComponent, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronLeft, Download, History, X } from "lucide-react";
import { formatEditor } from "../editor/format";
import { matchChord, chordOf } from "../shell/commands";
import { journalWriter } from "../editor/editor";
import type { SettingsValue } from "../shell/workspace";
import { d, t } from "../design/tokens.stylex";
import { saveAs } from "../vault/transfer";
import { Icon } from "./controls";
import { DraftWriter, documentKey, journalSource, resumeDraft } from "./drafts";
import type { JournalEvent } from "./model";
import { type Journal, packMarkdown } from "./store";
import { describe, summaryText, revisionTime } from "./stream";

const s = stylex.create({
  root: {
    position: "absolute",
    inset: 0,
    backgroundColor: t.canvas,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    zIndex: 5,
    "--editor-top": "10px",
    "--editor-end": "72px",
    "--gutter": "clamp(20px,6cqi,74px)",
    containerType: "inline-size",
  },
  nav: {
    display: "flex",
    flexShrink: 0,
    alignItems: "center",
    gap: 4,
    paddingInline: 12,
    height: 50,
    justifyContent: "space-between",
  },
  back: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    minHeight: 40,
    fontSize: 14,
    color: t.muted,
    paddingRight: 8,
    letterSpacing: "-.012em",
    ":hover": { color: t.ink },
  },
  actions: { display: "flex", alignItems: "center", gap: 4 },
  scroll: { flex: "1 1 0", minHeight: 0 },
  name: { marginInline: "var(--gutter)", paddingTop: "clamp(6px,5vh,62px)" },
  area: {
    width: "100%",
    maxWidth: "var(--measure)",
    marginInline: "auto",
    fontSize: "var(--font-size)",
  },
  title: {
    width: "100%",
    backgroundColor: "transparent",
    borderWidth: 0,
    display: "block",
    fontFamily: d.sans,
    fontWeight: 635,
    lineHeight: "1.3",
    fontSize: "clamp(25px,4cqi,32px)",
    letterSpacing: "-.031em",
    color: t.ink,
    outline: "none",
    caretColor: t.accent,
    padding: "5px 0",
    minWidth: 0,
    "::placeholder": { color: t.quiet },
  },
  save: {
    borderRadius: 99,
    fontSize: 14,
    fontWeight: 540,
    paddingInline: 16,
    height: 34,
    marginLeft: 6,
    color: t.canvas,
    backgroundColor: t.ink,
    ":disabled": { opacity: 0.44 },
  },
  warning: { fontSize: d.ui, color: t.danger, paddingBlock: 6 },
  detail: {
    color: t.faint,
    fontSize: d.small,
    fontVariantNumeric: "tabular-nums",
    paddingBlock: 6,
  },
  note: { paddingInline: 20, fontSize: d.ui, color: t.faint },
});
export type Target = {
  row?: JournalEvent;
  readOnly?: boolean;
  parents?: JournalEvent[];
  writer?: DraftWriter;
};
type Props = {
  db: Journal;
  navigation?: ReactNode;
  settings: SettingsValue;
  mobile: boolean;
  target: Target;
  close: () => void;
  sent: (event: JournalEvent) => void;
  history: (id: string) => void;
};
type State = { ready: boolean; title: string; busy: boolean; warning?: string; dirty: boolean };
export class DocumentView extends PureComponent<Props, State> {
  state: State = { ready: false, title: "", dirty: false, busy: false };
  private holder = createRef<HTMLDivElement>();
  private field = createRef<HTMLInputElement>();
  private editor?: ReturnType<typeof journalWriter>;
  private writer?: DraftWriter;
  private edits = 0;
  get editVersion() {
    return this.edits;
  }
  private timer = 0;
  private live = false;
  private open = 0;
  private initial: string | undefined;
  private source = journalSource("");
  private name = "";
  private base?: JournalEvent;
  private pending = false;
  private committed = false;
  componentDidMount() {
    this.live = true;
    document.addEventListener("visibilitychange", this.store);
    window.addEventListener("pagehide", this.store);
    window.addEventListener("damai:journal-back", this.back);
    void this.start().catch(this.error);
  }
  componentDidUpdate(previous: Props) {
    const { settings, mobile } = this.props;
    if (
      mobile !== previous.mobile ||
      settings.live !== previous.settings.live ||
      settings.tabSize !== previous.settings.tabSize ||
      settings.spellcheck !== previous.settings.spellcheck ||
      settings.vim !== previous.settings.vim
    )
      this.editor?.configure(settings, mobile);
  }
  componentWillUnmount() {
    this.live = false;
    this.open++;
    this.store();
    this.editor?.destroy();
    document.removeEventListener("visibilitychange", this.store);
    window.removeEventListener("pagehide", this.store);
    window.removeEventListener("damai:journal-back", this.back);
  }
  private error = (e: unknown) => {
    if (this.live) this.setState({ warning: describe(e), busy: false });
  };
  private format(block: boolean) {
    if (!this.editor || this.pending || this.committed || this.props.mobile) return;
    void formatEditor(this.editor.view, block).catch((e) => {
      if (this.live && !this.pending) this.setState({ warning: describe(e) });
    });
  }
  private start = async () => {
    const {
      db,
      target: { row, readOnly, parents, writer: initial },
    } = this.props;
    const request = ++this.open;
    const key = documentKey(row);
    const writer = readOnly ? undefined : (initial ?? (await resumeDraft(db, key, row, parents)));
    const restoring = writer?.current;
    const base = writer?.base ?? row;
    if (restoring?.base && !base) throw Error("The original document is unavailable.");
    const existing = base?.body.kind === "document" ? base.body.title : "";
    let text: string | undefined, warning: string | undefined;
    try {
      text = base ? await db.markdown(base) : "";
    } catch (error) {
      // A local writing draft holds the entire document. Keep it editable
      // and exportable even while the original is awaiting repair.
      if (!restoring) throw error;
      warning = "Original unavailable. You’re editing the draft saved on this device.";
    }
    if (!this.live || this.open !== request) return;
    this.initial = text;
    this.name = existing;
    this.base = base;
    this.writer = writer;
    const title = restoring?.title ?? existing,
      content = restoring?.text ?? text ?? "";
    this.source = journalSource(content);
    this.setState(
      {
        ready: true,
        title,
        warning,
        dirty: title !== existing || content !== text || !!writer?.parents,
      },
      () => {
        if (!this.live || request !== this.open) return;
        const { settings, mobile } = this.props;
        this.editor = journalWriter(
          this.holder.current!,
          settings,
          mobile,
          content,
          this.edited,
          readOnly,
          (action) => {
            if (!this.live) return;
            if (action === "formatcode" || action === "formatnote")
              return this.format(action === "formatcode");
            if (action === "quit") void this.close();
            else void this.save(action === "wq");
          },
        );
        if (!readOnly && !mobile) {
          if (!title) this.field.current?.focus({ preventScroll: true });
          else this.editor.view.focus();
        }
      },
    );
  };
  private edited = () => {
    if (this.committed || this.pending) return;
    this.edits++;
    if (!this.state.dirty) this.setState({ dirty: true });
    clearTimeout(this.timer);
    this.timer = window.setTimeout(this.store, 145);
  };
  private store = () => {
    clearTimeout(this.timer);
    this.timer = 0;
    const ed = this.editor?.view;
    if (!ed || !this.writer || this.committed || this.pending) return;
    if (!this.state.dirty && !this.writer.current) return;
    const text = this.source(ed.state.doc.toString()),
      title = this.field.current?.value ?? this.state.title;
    if (!this.writer.parents && this.name === title && text === this.initial) {
      // Undo to the original removes this draft, otherwise a subsequent
      // peer edit would appear to have vanished on the next open.
      void this.writer.discard().catch(this.error);
      return;
    }
    void this.writer.write(text, title, this.base?.id).catch(this.error);
  };
  private back = (e: Event) => {
    if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    void this.close();
  };
  private close = () => this.leaveTo(this.props.close);
  async leaveTo(next?: () => void) {
    if (this.pending) return false;
    this.store();
    const writer = this.writer;
    const draft = writer?.current;
    try {
      await writer?.flush();
      // A later keystroke or in-place save wins over navigation while the
      // IndexedDB write is in flight. Keep the editor on screen on failure.
      if (
        this.live &&
        !this.pending &&
        this.writer === writer &&
        writer?.current === draft &&
        !this.timer
      ) {
        next?.();
        return true;
      }
    } catch (e) {
      this.error(e);
    }
    return false;
  }
  private save = async (leave = true) => {
    const view = this.editor?.view,
      writer = this.writer;
    if (!view || !writer || this.pending) return;
    const title = this.state.title.trim(),
      text = this.source(view.state.doc.toString());
    if (!title) {
      this.field.current?.focus();
      return;
    }
    if (!text.trim()) {
      view.focus();
      return;
    }
    if (!writer.parents && this.name === title && text === this.initial) {
      clearTimeout(this.timer);
      this.pending = true;
      this.setState({ busy: true });
      try {
        await writer.discard();
        if (!this.live) return;
        if (leave) {
          this.committed = true;
          this.props.close();
        } else {
          this.pending = false;
          this.setState({ busy: false, dirty: false, title, warning: undefined });
        }
      } catch (e) {
        this.pending = false;
        this.error(e);
      }
      return;
    }
    this.store();
    this.pending = true;
    view.contentDOM.blur();
    this.setState({ busy: true, warning: undefined });
    try {
      const packed = await packMarkdown(text);
      const submission = await writer.sending();
      const saved = await this.props.db.send(
        { kind: "document", file: packed.ref, title, text: summaryText(text) },
        {
          files: [packed],
          parents: writer.parents ?? (this.base ? [this.base] : []),
          draft: submission.draft,
        },
      );
      submission.committed();
      if (!this.live) return;
      if (leave) {
        this.committed = true;
        this.props.sent(saved);
      } else {
        this.pending = false;
        this.initial = text;
        this.source = journalSource(text);
        this.name = title;
        this.base = saved;
        this.writer = new DraftWriter(this.props.db, documentKey(saved), undefined, saved);
        this.setState({ busy: false, dirty: false, title }, () => view.focus());
      }
    } catch (e) {
      this.pending = false;
      this.error(e);
    }
  };
  private download = () => {
    if (!this.editor) return;
    const name = (this.state.title.trim() || "Document")
      .replace(/[\p{Cc}/\\?%*:|"<>]/gu, "-")
      .slice(0, 140);
    void saveAs(
      new Blob([this.source(this.editor.view.state.doc.toString())], { type: "text/markdown" }),
      name + ".md",
    ).catch(this.error);
  };
  render() {
    const {
      target: { row, readOnly },
      history,
    } = this.props;
    const { dirty, busy, ready, title, warning } = this.state;
    const current = this.base ?? row;
    return (
      <section
        {...stylex.props(s.root)}
        data-journal-document=""
        aria-label="Markdown document"
        onKeyDown={(e) => {
          if (
            !readOnly &&
            !this.props.mobile &&
            !e.defaultPrevented &&
            this.editor?.view.hasFocus &&
            (e.altKey || e.ctrlKey || e.metaKey)
          ) {
            const id = matchChord(this.props.settings, chordOf(e.nativeEvent));
            if (id === "editor.formatCode" || id === "editor.formatNote") {
              e.preventDefault();
              this.format(id === "editor.formatCode");
              return;
            }
          }
          if ((e.metaKey || e.ctrlKey) && ["Enter", "s"].includes(e.key)) {
            e.preventDefault();
            if (!readOnly) void this.save(e.key === "Enter");
          }
          if (
            e.key === "Escape" &&
            !e.defaultPrevented &&
            (!this.props.settings.vim || this.props.mobile || e.target === this.field.current)
          ) {
            e.preventDefault();
            void this.close();
          }
        }}
      >
        <div {...stylex.props(s.nav)}>
          {this.props.navigation || (
            <button
              {...stylex.props(s.back)}
              onClick={() => void this.close()}
              aria-label="Back to Journal"
            >
              <ChevronLeft size={19} />
              Journal
            </button>
          )}
          <div {...stylex.props(s.actions)}>
            {current && !readOnly && (
              <Icon
                glyph={History}
                label="Document history"
                onClick={() => {
                  void this.leaveTo(() => history(current.message));
                }}
              />
            )}
            {ready && <Icon glyph={Download} label="Export Markdown" onClick={this.download} />}
            {!readOnly && (
              <button
                {...stylex.props(s.save)}
                disabled={!title.trim() || !ready || busy || !dirty}
                onClick={() => void this.save()}
              >
                {current ? "Save" : "Send"}
              </button>
            )}
            {this.props.navigation && (
              <Icon glyph={X} label="Back to Journal" onClick={() => void this.close()} />
            )}
          </div>
        </div>
        <div {...stylex.props(s.name)}>
          <div {...stylex.props(s.area)}>
            {warning && (
              <div role="alert" {...stylex.props(s.warning)}>
                {warning}
              </div>
            )}
            {ready && (
              <>
                {readOnly && row && <div {...stylex.props(s.detail)}>{revisionTime(row)}</div>}
                {!readOnly &&
                  row &&
                  this.writer?.current &&
                  !this.writer.matches(row, this.props.target.parents) &&
                  this.writer === this.props.target.writer && (
                    <div {...stylex.props(s.detail)}>
                      Draft based on an earlier version. Saving will keep both.
                    </div>
                  )}
                <input
                  {...stylex.props(s.title)}
                  ref={this.field}
                  placeholder="Untitled"
                  value={title}
                  maxLength={256}
                  readOnly={readOnly || busy}
                  onChange={(e) => {
                    this.setState({ title: e.currentTarget.value });
                    this.edited();
                  }}
                  aria-label="Document title"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      this.editor?.view.focus();
                    }
                  }}
                />
              </>
            )}
          </div>
        </div>
        <div {...stylex.props(s.scroll)} inert={busy} ref={this.holder} />
      </section>
    );
  }
}
