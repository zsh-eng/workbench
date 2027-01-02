import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowUp,
  Camera,
  Check,
  FileText,
  Download,
  Image,
  MapPin,
  Mic,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { composingKey } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import { haptic } from "../design/haptics";
import { Icon, Option, Options } from "./controls";
import { locate, pickPhotos, preparePhoto, type PickedPhoto } from "./capture";
import { type DraftWriter, entryKey, resumeDraft, inspectUnsent } from "./drafts";
import { saveAs } from "../vault/transfer";
import { missingItem, recoverAttachment, type RepairAction } from "./recovery";
import { describe, excerpt } from "./stream";
import type { JournalBody, JournalEvent, JournalReply, Photo } from "./model";
import { Quotation } from "./Quotation";
import { DraftChanged, pack, type Journal, type Packed, type Staged } from "./store";
import { Clip, Place, useURL } from "./Media";
import { Recorder, type RecorderControls } from "./Recorder";

export type ComposerHandle = {
  flush(): Promise<void>;
  reply(row: JournalEvent): boolean;
};
type Props = {
  ref?: Ref<ComposerHandle>;
  db: Journal;
  mobile: boolean;
  active: boolean;
  edit?: JournalEvent;
  writer?: DraftWriter;
  parents?: JournalEvent[];
  cancel: () => void;
  sent: (e: JournalEvent) => void;
  newDocument: () => void;
  fault: (message: string) => void;
};
const s = stylex.create({
  dock: {
    flexShrink: 0,
    width: "100%",
    padding: "0 18px 21px",
    marginInline: "auto",
    maxWidth: 744,
    position: "relative",
    zIndex: 2,
    "@media (max-width:640px)": { padding: "0 9px 9px" },
  },
  frame: {
    display: "flex",
    flexDirection: "column",
    boxShadow: t.miniShadow,
    backgroundColor: t.pop,
    borderRadius: 24,
    padding: 4,
    ":focus-within": { boxShadow: "0 0 0 1px var(--line),0 4px 16px -8px rgba(18,28,26,.16)" },
  },
  line: { display: "flex", alignItems: "flex-end", gap: 4, position: "relative" },
  form: {
    fontFamily: d.sans,
    borderWidth: 0,
    backgroundColor: "transparent",
    display: "block",
    fontSize: 15,
    caretColor: t.accent,
    lineHeight: "22px",
    letterSpacing: "-.012em",
    outline: "none",
    padding: "8px 3px",
    margin: 0,
    resize: "none",
    color: t.ink,
    flex: "1 1 0",
    minWidth: 0,
    maxHeight: "min(29dvh,190px)",
    minHeight: 38,
    overflowY: "auto",
    overscrollBehavior: "contain",
    "::placeholder": { color: t.quiet },
    "@media (pointer:coarse)": {
      fontSize: 16,
      lineHeight: "23px",
      paddingBlock: 10,
      minHeight: 44,
    },
  },
  icon: {
    height: 38,
    width: 38,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    "@media (pointer:coarse)": { width: 44, height: 44 },
  },
  add: {
    display: "grid",
    placeItems: "center",
    height: 32,
    width: 32,
    borderRadius: 40,
    flexShrink: 0,
    backgroundColor: { default: t.panel, ":hover": t.well },
    color: t.muted,
    position: "relative",
    touchAction: "manipulation",
    "::before": { content: '""', position: "absolute", inset: -3 },
    "@media (pointer:coarse)": { height: 38, width: 38 },
  },
  symbol: {
    display: "grid",
    pointerEvents: "none",
    transition: "transform 165ms cubic-bezier(.22,.8,.2,1)",
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  },
  turned: { transform: "rotate(45deg)" },
  open: { backgroundColor: t.well, color: t.ink },
  primary: {
    backgroundColor: t.ink,
    color: t.canvas,
    ":hover": { backgroundColor: t.ink },
    ":disabled": { opacity: 0.36 },
  },
  floating: { position: "absolute", bottom: "calc(100% + 12px)", left: 0, zIndex: 2 },
  edit: { display: "flex", alignItems: "center", gap: 9, padding: "4px 4px 4px 13px" },
  bar: { flex: "1 1 0", minWidth: 0, borderLeft: "2px solid var(--accent)", paddingLeft: 10 },
  message: {
    fontSize: d.ui,
    color: t.faint,
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    overflow: "hidden",
    marginTop: 2,
  },
  hint: { fontSize: d.small, color: t.accent, fontWeight: 560 },
  recovery: { gap: 2, padding: "4px 0 4px 10px" },
  recoveryLabel: {
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: t.muted,
    fontWeight: 450,
    fontSize: d.small,
    marginTop: 2,
  },
  restore: {
    color: t.accent,
    fontSize: d.ui,
    fontWeight: 520,
    padding: "7px 6px",
    borderRadius: 8,
    flexShrink: 0,
    minHeight: 34,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  progress: { paddingInline: 16, paddingBlock: 8, fontSize: d.ui, color: t.faint },
  alert: { paddingInline: 16, paddingBlock: 6, fontSize: d.ui, color: t.muted, lineHeight: "1.4" },
  discard: { color: t.danger, fontWeight: 510, paddingBlock: 4, marginLeft: 8 },
  album: {
    display: "flex",
    overflowX: "auto",
    overscrollBehaviorX: "contain",
    alignItems: "center",
    padding: "6px 4px 4px",
    gap: 6,
    scrollbarWidth: "thin",
  },
  tile: {
    position: "relative",
    width: 72,
    height: 72,
    borderRadius: 14,
    flexShrink: 0,
    overflow: "hidden",
    backgroundColor: t.well,
  },
  photo: { height: "100%", width: "100%", objectFit: "cover" },
  close: {
    position: "absolute",
    top: 3,
    right: 3,
    width: 25,
    height: 25,
    display: "grid",
    placeItems: "center",
    borderRadius: 99,
    backgroundColor: "rgba(10,10,10,.55)",
    color: "white",
  },
  preview: { flex: "1 1 0", minWidth: 0 },
  hide: { display: "none" },
  indent: { paddingLeft: 13 },
});
function Thumb({ file, remove }: { file: Blob; remove: () => void }) {
  const src = useURL(file);
  return (
    <div {...stylex.props(s.tile)}>
      <img src={src} alt="" {...stylex.props(s.photo)} />
      <button {...stylex.props(s.close)} onClick={remove} aria-label="Remove photo">
        <X size={16} />
      </button>
    </div>
  );
}
function Preview({ staged, stage }: { staged: Staged; stage: (next?: Staged) => void }) {
  const { body, files } = staged;
  if (body.kind === "photos")
    return (
      <div {...stylex.props(s.album)}>
        {body.photos.map((p, i) => (
          <Thumb
            key={p.preview.digest + i}
            file={files[2 * i + 1].blob}
            remove={() => {
              if (body.photos.length === 1) stage();
              else
                stage({
                  body: { ...body, photos: body.photos.filter((_, k) => k !== i) },
                  files: files.filter((_, k) => Math.floor(k / 2) !== i),
                });
            }}
          />
        ))}
      </div>
    );
  return (
    <div {...stylex.props(s.edit)}>
      <div {...stylex.props(s.preview)}>
        {body.kind === "place" ? <Place body={body} /> : <Clip body={body} blob={files[0].blob} />}
      </div>
      <Icon glyph={X} label="Remove attachment" onClick={() => stage()} />
    </div>
  );
}
async function images(picks: PickedPhoto[]): Promise<Staged> {
  if (picks.length > 12) throw Error("Choose up to 12 photos at a time.");
  const photos: Photo[] = [],
    files: Packed[] = [];
  for (const pick of picks) {
    const { original, thumbnail, width, height, takenAt } = await preparePhoto(pick);
    const file = await pack(original);
    const preview = await pack(thumbnail);
    files.push(file, preview);
    photos.push({
      file: file.ref,
      preview: preview.ref,
      name: original.name.slice(0, 512).toWellFormed(),
      width,
      height,
      takenAt,
      modifiedAt: original.lastModified > 0 ? original.lastModified : undefined,
    });
  }
  return { body: { kind: "photos", photos, text: "" }, files };
}

export function Composer({
  ref,
  db,
  mobile,
  active,
  edit: requested,
  writer: initial,
  parents: resolving,
  cancel,
  newDocument,
  sent,
  fault,
}: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const visible = useRef(active);
  useLayoutEffect(() => {
    visible.current = active;
  }, [active]);
  const [draft, setDraft] = useState<DraftWriter>();
  const [reply, setReply] = useState<JournalReply>();
  const keep = (writer: DraftWriter) => {
    setDraft(writer);
    setReply(writer.current?.reply);
  };
  const focusReply = useRef(false);
  const [unwritten, warn] = useState("");
  const [ownershipLost, setLost] = useState(false);
  const [readAttempt, retryOpen] = useState(0);
  const edit = draft?.base ?? requested;
  const parents = draft ? draft.parents : resolving;
  const resumed = !!draft && !draft.matches(requested, resolving);
  const [text, type] = useState(requested?.body.text ?? "");
  const [menu, reveal] = useState(false);
  const [retried, setRetried] = useState(false);
  const missing = draft?.unavailable;
  const problem = missing && missingItem(missing);
  const report = (e: unknown) => {
    if (missing && e instanceof DraftChanged) {
      setLost(true);
      warn("Another window changed this draft.");
    } else warn(describe(e));
  };
  const track = (writer: DraftWriter, pending: Promise<void>) => {
    const value = writer.current;
    void pending.then(
      () => {
        if (alive.current && writer.current === value) warn("");
      },
      (e) => {
        if (alive.current && writer.current === value) report(e);
      },
    );
  };
  const [staged, showAttachment] = useState<Staged>();
  const stage = (next?: Staged) => {
    showAttachment(next);
    if (draft) track(draft, draft.attach(next));
  };
  const [recording, record] = useState(false),
    trigger = useRef<RecorderControls>(null);
  const [working, setWork] = useState("");
  const busy = useRef(false),
    alive = useRef(true);
  const focus = () => field.current?.focus({ preventScroll: true });
  const respond = (target?: JournalReply) => {
    if (!draft || edit || recording || busy.current) return false;
    reveal(false);
    track(draft, draft.replyTo(target));
    setReply(target);
    return true;
  };
  useEffect(() => {
    let live = true;
    alive.current = true;
    const key = entryKey(requested);
    void (initial ? Promise.resolve(initial) : resumeDraft(db, key, requested, resolving)).then(
      (writer) => {
        if (!live) return;
        keep(writer);
        warn("");
        showAttachment(writer.staged);
        type(writer.current?.text ?? requested?.body.text ?? "");
        if (requested)
          requestAnimationFrame(() => {
            if (live) field.current?.focus({ preventScroll: true });
          });
      },
      (e) => {
        if (live) warn(describe(e));
      },
    );
    return () => {
      live = false;
      alive.current = false;
    };
  }, [db, requested, resolving, initial, field, readAttempt]);
  useImperativeHandle(ref, () => ({
    reply(row) {
      if (!respond({ message: row.message, revision: row.id })) return false;
      focusReply.current = true;
      return true;
    },
    async flush() {
      if (busy.current) throw Error("Finish the current Journal action before leaving.");
      // Leaving Journal stops the microphone immediately, but encoding and
      // staging its last bytes can still be in progress behind Notes.
      await trigger.current?.flush();
      if (draft?.current) await draft.flush();
    },
  }));
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !active || recording) return;
    // The entry sheet must release focus before the composer can take it.
    if (focusReply.current) {
      focusReply.current = false;
      el.focus({ preventScroll: true });
    }
    const resize = () => {
      const prev = el.scrollTop;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
      if (prev) el.scrollTop = prev;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [field, text, active, recording, reply]);
  useEffect(() => {
    if (!active) return;
    const escape = (e: Event) => {
      if (e.defaultPrevented) return;
      if (menu) {
        reveal(false);
        e.preventDefault();
      } else if (field.current === document.activeElement && mobile) {
        field.current?.blur();
        e.preventDefault();
      } else if (edit) {
        cancel();
        e.preventDefault();
      } else if (recording) {
        window.dispatchEvent(new Event("damai:journal-stop"));
        e.preventDefault();
      }
    };
    const closeMenu = () => reveal(false);
    window.addEventListener("damai:journal-back", escape);
    window.addEventListener("damai:journal-stop", closeMenu);
    return () => {
      window.removeEventListener("damai:journal-back", escape);
      window.removeEventListener("damai:journal-stop", closeMenu);
    };
  }, [active, cancel, edit, field, menu, mobile, recording]);

  // A damaged draft cannot be sent to resolve a cross-window conflict.
  // Read the new owner's version without discarding anything in storage.
  const reopen = async (copy: boolean) => {
    if (!ownershipLost || !missing || busy.current) return;
    busy.current = true;
    setWork("recovering");
    try {
      if (copy && text) {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          warn("Copy the caption manually before opening the latest draft.");
          return;
        }
      }
      const next = await resumeDraft(db, entryKey());
      if (!alive.current) return;
      keep(next);
      showAttachment(next.staged);
      type(next.current?.text ?? "");
      setRetried(false);
      setLost(false);
      warn("");
    } catch (e) {
      if (alive.current) report(e);
    } finally {
      busy.current = false;
      if (alive.current) setWork("");
    }
  };
  const saveOriginal = async () => {
    if (!draft?.current || !problem?.previewOnly || busy.current) return;
    try {
      const file = await db.draftPhoto((await draft.flush())!, problem.index);
      const name = (file.name.split(/[\\/]/).pop() || "Photo").replace(/[\p{Cc}:*?"<>|]/gu, "-");
      await saveAs(file, name === "." || name === ".." ? "Photo" : name);
    } catch (e) {
      if (alive.current) report(e);
    }
  };
  const repair = async (action: RepairAction) => {
    if (!draft || !missing || busy.current) return;
    busy.current = true;
    setWork("recovering");
    try {
      const next = await recoverAttachment(draft, action);
      if (!alive.current || !next) return;
      keep(next);
      showAttachment(next.staged);
      setRetried(!!next.unavailable && action === "retry");
      warn("");
    } catch (e) {
      if (alive.current && !(e instanceof DOMException && e.name === "AbortError")) report(e);
    } finally {
      busy.current = false;
      if (alive.current) setWork("");
    }
  };
  const attach = async (kind: "camera" | "photos" | "place", pasted?: File[]) => {
    if (!visible.current || busy.current || edit || recording || staged || missing || !draft)
      return;
    busy.current = true;
    reveal(false);
    try {
      if (kind === "place") {
        setWork("Finding location…");
        const point = await locate();
        if (alive.current) stage({ body: { kind: "place", text: "", ...point }, files: [] });
      } else {
        setWork("Preparing photos…");
        const chosen = pasted
          ? pasted.map((file) => ({ file }))
          : await pickPhotos(kind === "camera");
        if (chosen.length && alive.current) {
          const next = await images(chosen);
          if (alive.current) stage(next);
        }
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) fault(describe(e));
    } finally {
      busy.current = false;
      if (alive.current) setWork("");
    }
  };
  const content = !!text.trim() || !!staged || (!!edit && edit.body.kind !== "text");
  const submit = async () => {
    if (!draft || !content || busy.current || recording || missing) return;
    busy.current = true;
    setWork("sending");
    try {
      const typed = text.trimEnd();
      const body: JournalBody = edit
        ? { ...edit.body, text: typed }
        : staged
          ? { ...staged.body, text: typed }
          : { kind: "text", text: typed };
      const version = await draft.sending();
      const result = await db.send(body, {
        parents: parents ?? (edit ? [edit] : []),
        files: staged?.files,
        draft: version.draft,
        reply: version.reply,
      });
      version.committed();
      if (!alive.current) return;
      type("");
      setReply(undefined);
      warn("");
      showAttachment(undefined);
      if (visible.current) haptic("snap");
      if (visible.current || edit) sent(result);
      if (visible.current && !mobile && !edit) focus();
    } catch (e) {
      // A stored Blob can become unreadable after the initial size check.
      // Only inspect the same private draft, never a peer's newer text.
      if (staged && draft.current && alive.current) {
        const damaged = await inspectUnsent(db, draft.current).catch(() => undefined);
        if (damaged && alive.current) {
          keep(damaged);
          setRetried(false);
          showAttachment(undefined);
          return;
        }
      }
      fault(describe(e));
    } finally {
      busy.current = false;
      if (alive.current) setWork("");
    }
  };
  return (
    <div {...stylex.props(s.dock)} data-composer="">
      <div {...stylex.props(s.frame)}>
        {!edit && reply && (
          <div {...stylex.props(s.edit)}>
            <div {...stylex.props(s.bar)} role="status">
              <div {...stylex.props(s.hint)}>Replying to</div>
              <div {...stylex.props(s.message)}>
                <Quotation db={db} reply={reply} />
              </div>
            </div>
            <Icon
              label="Cancel reply"
              glyph={X}
              disabled={!!working || recording}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (respond()) focus();
              }}
            />
          </div>
        )}
        {edit && (
          <div {...stylex.props(s.edit)}>
            <div {...stylex.props(s.bar)}>
              <div {...stylex.props(s.hint)}>
                {resumed
                  ? "Resumed earlier draft"
                  : parents
                    ? "Resolve edits"
                    : edit.body.kind === "text"
                      ? "Edit entry"
                      : "Edit caption"}
              </div>
              <div {...stylex.props(s.message)}>{excerpt(edit.body.text) || "Attachment"}</div>
            </div>
            <Icon
              label={resumed || unwritten ? "Close and keep draft" : "Cancel edit"}
              glyph={X}
              onClick={() => {
                if (!busy.current) {
                  if (!resumed && !unwritten)
                    void draft?.discard().catch((e) => fault(describe(e)));
                  cancel();
                }
              }}
            />
          </div>
        )}
        {unwritten && (
          <div role="alert" {...stylex.props(s.alert)}>
            {unwritten}
            {!draft && (
              <button
                type="button"
                {...stylex.props(s.restore)}
                onClick={() => retryOpen((n) => n + 1)}
              >
                Retry
              </button>
            )}
            {ownershipLost && missing && (
              <div>
                {text && (
                  <button
                    type="button"
                    {...stylex.props(s.restore)}
                    disabled={!!working}
                    onClick={() => void reopen(true)}
                  >
                    Copy caption and open latest
                  </button>
                )}
                <button
                  type="button"
                  {...stylex.props(text ? s.discard : s.restore)}
                  disabled={!!working}
                  onClick={() => void reopen(false)}
                >
                  {text ? "Discard my caption" : "Open latest draft"}
                </button>
              </div>
            )}
            {edit && (
              <button
                {...stylex.props(s.discard)}
                onClick={() => {
                  if (!draft || busy.current) return;
                  void draft.discard().then(cancel, (e) => fault(describe(e)));
                }}
              >
                Discard this edit
              </button>
            )}
          </div>
        )}
        {staged && (
          <div inert={!!working}>
            <Preview staged={staged} stage={stage} />
          </div>
        )}
        {problem && missing && !ownershipLost && (
          <div {...stylex.props(s.edit, s.recovery)} inert={!!working}>
            <div {...stylex.props(s.bar)} role="status">
              <div {...stylex.props(s.message)} title={problem.label}>
                {problem.label}
              </div>
              <div {...stylex.props(s.recoveryLabel)}>
                {draft.needsRecheck
                  ? "Check again"
                  : problem.previewOnly
                    ? "Preview unavailable"
                    : retried
                      ? "Still unavailable"
                      : "File unavailable"}
              </div>
            </div>
            <button
              type="button"
              disabled={draft.needsRecheck}
              aria-label={problem.previewOnly ? "Rebuild photo preview" : "Choose original…"}
              title={problem.previewOnly ? "Rebuild photo preview" : "Choose original…"}
              {...stylex.props(s.restore)}
              onClick={() => void repair("restore")}
            >
              {problem.previewOnly ? "Rebuild" : "Restore…"}
            </button>
            {problem.previewOnly && !draft.needsRecheck ? (
              <Icon
                glyph={Download}
                size={16}
                label="Save original photo"
                onClick={() => void saveOriginal()}
              />
            ) : (
              <Icon
                glyph={RefreshCw}
                size={16}
                label="Retry attachment"
                onClick={() => void repair("retry")}
              />
            )}
            <Icon
              glyph={X}
              disabled={draft.needsRecheck}
              label={
                missing.body.kind === "photos"
                  ? "Remove unavailable photo"
                  : "Remove unavailable recording"
              }
              onClick={() => void repair("remove")}
            />
          </div>
        )}
        {working && working !== "sending" && working !== "recovering" && (
          <div role="status" {...stylex.props(s.progress)}>
            {working}
          </div>
        )}
        <div {...stylex.props(s.line)}>
          {!edit && !recording && !staged && !missing && (
            <div {...stylex.props(s.icon)}>
              <button
                type="button"
                aria-label="Add to Journal"
                onMouseDown={(e) => e.preventDefault()}
                aria-expanded={menu}
                {...stylex.props(s.add, menu && s.open)}
                onClick={() => reveal(!menu)}
                disabled={!active || !!working || !draft}
              >
                <span {...stylex.props(s.symbol, menu && s.turned)}>
                  <Plus size={22} strokeWidth={1.75} />
                </span>
              </button>
              {menu && active && (
                <div {...stylex.props(s.floating)}>
                  <Options label="Add to Journal" dismiss={() => reveal(false)}>
                    {mobile && (
                      <Option glyph={Camera} label="Camera" onClick={() => void attach("camera")} />
                    )}
                    <Option glyph={Image} label="Photos" onClick={() => void attach("photos")} />
                    <Option
                      glyph={Mic}
                      label="Voice"
                      onClick={() => {
                        reveal(false);
                        trigger.current?.start();
                      }}
                    />
                    <Option glyph={MapPin} label="Location" onClick={() => void attach("place")} />
                    <Option
                      glyph={FileText}
                      label="Document"
                      onClick={() => {
                        reveal(false);
                        newDocument();
                      }}
                    />
                  </Options>
                </div>
              )}
            </div>
          )}
          <textarea
            ref={field}
            rows={1}
            maxLength={32768}
            aria-label={edit ? "Edit entry" : "Journal message"}
            placeholder={
              missing || staged || (edit && edit.body.kind !== "text") ? "Add a caption" : "Message"
            }
            autoCapitalize="sentences"
            enterKeyHint={mobile ? "enter" : "send"}
            {...stylex.props(
              s.form,
              recording && s.hide,
              (!!edit || !!staged || !!missing) && s.indent,
            )}
            value={text}
            readOnly={!draft || working === "sending" || working === "recovering"}
            onChange={(e) => {
              const v = e.currentTarget.value;
              type(v);
              if (draft) track(draft, draft.write(v, undefined, edit?.id));
            }}
            onPaste={(e) => {
              if (!e.clipboardData.files.length || edit || staged || missing) return;
              e.preventDefault();
              void attach("photos", Array.from(e.clipboardData.files));
            }}
            onKeyDown={(e) => {
              if (composingKey(e.nativeEvent)) return;
              if (e.key === "Escape") {
                if (edit) cancel();
                else if (reply) respond();
                else e.currentTarget.blur();
                e.preventDefault();
                return;
              }
              if (e.key === "Enter" && !e.shiftKey && (!mobile || e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          {!edit && !staged && !working && !missing && draft && (
            <div {...stylex.props(content && !recording && s.hide, recording && s.preview)}>
              <Recorder
                enabled={active}
                recording={record}
                trigger={trigger}
                done={stage}
                fail={fault}
              />
            </div>
          )}
          {!recording && !missing && (content || edit) && (
            <div {...stylex.props(s.icon)}>
              <button
                type="button"
                {...stylex.props(s.add, s.primary)}
                aria-label={edit ? "Save edit" : "Send message"}
                disabled={!draft || !content || !!working}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void submit()}
              >
                {edit ? (
                  <Check size={18} strokeWidth={2.3} />
                ) : (
                  <ArrowUp size={20} strokeWidth={2.3} />
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
