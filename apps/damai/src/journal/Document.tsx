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
import { DraftChanged, type Journal, packMarkdown } from "./store";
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
    fontFamily: "var(--body)",
    marginInline: "auto",
    fontSize: "var(--font-size)",
  },
  title: {
    width: "100%",
    backgroundColor: "transparent",
    borderWidth: 0,
    display: "block",
    // Use the same em base and writing preferences as a live Markdown H1.
    fontFamily: "var(--heading-font, var(--sans))",
    fontWeight: 500,
    lineHeight: "1.2",
    fontSize: "1.86em",
    letterSpacing: "var(--title-track, -.033em)",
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
  revise?: (row: JournalEvent, parents?: JournalEvent[]) => void;
};
type State = { ready: boolean; title: string; manual: boolean; warning?: string; dirty: boolean };
export class DocumentView extends PureComponent<Props, State> {
  state: State = { ready: false, title: "", dirty: false, manual: false };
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
  private checkpoint = 0;
  private saving?: Promise<boolean>;
  private created?: JournalEvent;
  private publishing = false;
  private lostDraft = false;
  private deferred?: { text: string; title: string };
  private get automatic() {
    return !this.props.mobile && !this.state.manual;
  }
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
    clearTimeout(this.checkpoint);
    this.open++;
    this.store();
    this.editor?.destroy();
    document.removeEventListener("visibilitychange", this.store);
    window.removeEventListener("pagehide", this.store);
    window.removeEventListener("damai:journal-back", this.back);
  }
  private error = (e: unknown) => {
    if (!this.live) return;
    clearTimeout(this.checkpoint);
    if (e instanceof DraftChanged) this.lostDraft = true;
    const warning =
      e instanceof DraftChanged
        ? "This draft changed in another window. Save your version to keep both."
        : describe(e);
    this.setState({ warning, manual: true });
  };
  private format(block: boolean) {
    if (!this.editor || this.props.mobile) return;
    void formatEditor(this.editor.view, block).catch((e) => {
      if (this.live) this.setState({ warning: describe(e) });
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
        // Never publish a recovered draft or resolve concurrent versions
        // merely because the author opened the editor to look at them.
        manual: !!restoring || !!writer?.parents,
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
            else void this.write(action === "wq");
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
    if (!this.writer) return;
    this.edits++;
    // Resizing a window must never publish a draft written under Send.
    if (this.props.mobile && !this.state.manual) this.setState({ dirty: true, manual: true });
    else if (!this.state.dirty) this.setState({ dirty: true });
    clearTimeout(this.timer);
    this.timer = window.setTimeout(this.store, 145);
    clearTimeout(this.checkpoint);
    // Drafts are cheap. A revision includes all the Markdown and enters
    // the sync outbox, so group pauses after the first creation.
    if (this.automatic)
      this.checkpoint = window.setTimeout(() => void this.save(), this.base ? 15000 : 1200);
  };
  private store = () => {
    clearTimeout(this.timer);
    this.timer = 0;
    const ed = this.editor?.view;
    if (!ed || !this.writer || (!this.edits && !this.writer.current)) return;
    const value = {
      text: this.source(ed.state.doc.toString()),
      title: this.field.current?.value ?? this.state.title,
    };
    // A committed root changes the draft key from "new" to its message ID.
    // Keep typing active while the transaction owns the old key.
    if (this.publishing) this.deferred = value;
    else this.persist(value);
  };
  private persist({ text, title }: { text: string; title: string }) {
    const writer = this.writer!;
    if (
      (!writer.parents && this.name === title && text === this.initial) ||
      (!this.base && !title.trim() && !text.trim())
    ) {
      // Undo to the original must not mask a newer revision on reopen.
      if (writer.current) void writer.discard().catch(this.error);
      return;
    }
    void writer.write(text, title, this.base?.id).catch(this.error);
  }
  private back = (e: Event) => {
    if (e.defaultPrevented || document.querySelector("dialog[open],[data-journal-panel]")) return;
    e.preventDefault();
    void this.close();
  };
  private finish = () => {
    if (this.created) this.props.sent(this.created);
    else this.props.close();
  };
  private close = () => this.leaveTo(this.finish);
  async leaveTo(next?: () => void) {
    const version = this.edits;
    const saved = await this.save();
    if (!saved || !this.live || version !== this.edits) return false;
    next?.();
    return true;
  }
  private async write(leave: boolean) {
    if ((await this.save(true)) && leave && this.live) this.finish();
  }
  private async save(explicit = false): Promise<boolean> {
    clearTimeout(this.checkpoint);
    const version = this.edits;
    // Navigation joins an outstanding checkpoint. If the author typed
    // since it started, flush the newer snapshot before leaving.
    while (this.saving) {
      if (!(await this.saving) || !this.live || this.edits !== version) return false;
    }
    this.store();
    const writer = this.writer;
    if (!writer) return true;
    const task = this.commit(writer, version, explicit).catch((error) => {
      this.error(error);
      return false;
    });
    this.saving = task;
    const ok = await task;
    this.saving = undefined;
    return ok && this.live && version === this.edits;
  }
  private async commit(writer: DraftWriter, version: number, explicit: boolean) {
    // Saving a selected conflict version is itself a resolution, even if
    // the author kept that version byte for byte. Merely viewing it isn't.
    if (explicit && writer.parents && !writer.current && this.editor)
      this.persist({
        text: this.source(this.editor.view.state.doc.toString()),
        title: this.state.title,
      });
    const snapshot = writer.current;
    if (!explicit || !snapshot) await writer.flush();
    if (this.edits !== version) return true;
    if (!snapshot) {
      if (this.live && this.state.dirty) this.setState({ dirty: false });
      return true;
    }
    // A competing tab can take ownership even after flush succeeded.
    // Keep this window open until its version is explicitly saved.
    if (!explicit && this.lostDraft) return false;
    if (!explicit && !this.automatic) return true;
    const text = snapshot.text,
      title = snapshot.title ?? "";
    if (this.props.mobile && (!title.trim() || !text.trim())) {
      if (!title.trim()) this.field.current?.focus();
      else this.editor?.view.focus();
      return false;
    }
    const packed = await packMarkdown(text);
    if (this.edits !== version || !this.live) return true;
    this.publishing = true;
    try {
      const submission = await writer.sending();
      const saved = await this.props.db.send(
        {
          kind: "document",
          file: packed.ref,
          title: title.trim() || "Untitled",
          text: summaryText(text),
        },
        {
          files: [packed],
          parents: writer.parents ?? (this.base ? [this.base] : []),
          draft: submission.draft,
          requireDraft: !explicit,
        },
      );
      submission.committed();
      this.lostDraft = false;
      if (!this.base) this.created = saved;
      this.initial = text;
      this.source = journalSource(text);
      this.name = title;
      this.base = saved;
      this.writer = new DraftWriter(this.props.db, documentKey(saved), undefined, saved);
      if (this.live)
        this.setState({
          manual: this.edits !== version && this.state.manual,
          dirty: this.edits !== version,
          warning: undefined,
        });
      return true;
    } finally {
      this.publishing = false;
      if (this.deferred) {
        this.persist(this.deferred);
        this.deferred = undefined;
      }
    }
  }
  private copy = async () => {
    if (!this.editor) return;
    try {
      await navigator.clipboard.writeText(this.source(this.editor.view.state.doc.toString()));
    } catch (e) {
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
    const { dirty, ready, title, warning } = this.state;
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
            if (!readOnly) void this.write(e.key === "Enter");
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
            {readOnly && ready && row && this.props.target.parents && this.props.revise && (
              <button
                {...stylex.props(s.save)}
                onClick={() => this.props.revise?.(row, this.props.target.parents)}
              >
                Edit from here
              </button>
            )}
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
            {!readOnly && !this.automatic && (
              <button
                {...stylex.props(s.save)}
                disabled={(this.props.mobile && !title.trim()) || !ready || !dirty}
                onClick={() => void this.write(true)}
              >
                {current || !this.props.mobile ? "Save" : "Send"}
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
                {!ready && (
                  <button
                    {...stylex.props(s.save)}
                    onClick={() => void this.start().catch(this.error)}
                  >
                    Retry
                  </button>
                )}
                {ready && !readOnly && this.state.manual && (
                  <button {...stylex.props(s.save)} onClick={() => void this.copy()}>
                    Copy text
                  </button>
                )}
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
                  readOnly={readOnly}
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
        <div {...stylex.props(s.scroll)} ref={this.holder} />
      </section>
    );
  }
}
