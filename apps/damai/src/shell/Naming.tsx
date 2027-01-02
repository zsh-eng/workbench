import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { d, t } from "../design/tokens.stylex";
import { Check, Link2, Link2Off, X } from "lucide-react";
import { ui } from "../design/ui";
import { composingKey } from "../design/platform";
import { directory, displayName, notePath, validPath } from "../vault/records";
import type { Entry } from "../vault/types";
import type { Controller } from "./controller";
import type { Naming } from "./workspace";

const s = stylex.create({
  title: { position: "relative", pointerEvents: "auto", zIndex: 2 },
  input: {
    width: "100%",
    minWidth: 0,
    textAlign: "center",
    backgroundColor: "transparent",
    height: 32,
    color: t.ink,
    outlineStyle: "none",
    borderRadius: d.s,
    fontSize: "13px",
    fontWeight: 450,
    letterSpacing: "-.01em",
    lineHeight: "27px",
    "@media(pointer:coarse)": {
      fontSize: 16,
      fontWeight: 610,
      letterSpacing: "-.025em",
      height: 44,
    },
  },
  failure: {
    position: "absolute",
    top: "100%",
    insetInline: 0,
    backgroundColor: t.canvas,
    padding: 5,
    textAlign: "center",
  },
  meta: {
    position: "absolute",
    top: "100%",
    left: "50%",
    transform: "translateX(-50%)",
    width: "max-content",
    maxWidth: "min(88vw, 300px)",
    textAlign: "center",
    paddingInline: 10,
    paddingBlock: 4,
    backgroundColor: t.canvas,
    borderRadius: d.m,
    boxShadow: "0 2px 10px #0000000d",
  },
  touchAction: {
    display: "grid",
    placeItems: "center",
    width: 44,
    height: 44,
    flexShrink: 0,
    borderRadius: "50%",
    color: { default: t.muted, ":active": t.ink },
    backgroundColor: { default: "transparent", ":active": t.hover },
  },
  confirm: { color: t.accent },
  editing: { position: "relative" },
  linked: { paddingInline: "min(22%, 44px)" },
  linkControl: {
    position: "absolute",
    insetInlineEnd: 0,
    top: 0,
    bottom: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    fontSize: d.micro,
    fontVariantNumeric: "tabular-nums",
    width: "min(22%,44px)",
    color: t.accent,
    borderRadius: d.s,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  unlinked: { color: t.muted },
});
const reason = (e: unknown) => (e instanceof Error ? e.message : "Couldn’t save the name.");
const join = (folder: string, file: string) => (folder ? folder + "/" + file : file);

export function NewTitle({ c, entry }: { c: Controller; entry: Entry }) {
  const { w } = c;
  const { id } = entry;
  const draft = w.titleDraft(id);
  const submit = (value: string, focus: boolean) => {
    const current = w.titleDraft(id);
    if (!current || current.saving) return;
    const name = value.trim();
    if (!name) {
      w.editTitle(id);
      if (focus) c.view?.focus();
      return;
    }
    let path: string;
    try {
      path = notePath(join(directory(entry.path), name));
      if (w.vault.conflicts(path, entry)) throw Error("Name already in use");
    } catch (e) {
      w.editTitle(id, { value, error: reason(e) });
      return;
    }
    const saving = { value, saving: true };
    w.editTitle(id, saving);
    void c.nameFile(entry, path).then(
      () => {
        if (w.titleDraft(id) !== saving) return;
        w.editTitle(id);
        if (focus && w.active === id && !w.state.layer) c.view?.focus();
      },
      (e) => {
        if (w.titleDraft(id) === saving) w.editTitle(id, { value, error: reason(e) });
      },
    );
  };
  return (
    <div {...stylex.props(ui.fill, s.title)}>
      <input
        defaultValue={draft?.value}
        readOnly={draft?.saving}
        {...stylex.props(s.input)}
        aria-label="New note"
        placeholder={entry.path.replace(/\.md$/i, "")}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={!!draft?.error}
        onFocus={(e) => {
          if (!w.titleDraft(id)) w.editTitle(id, { value: e.currentTarget.value });
        }}
        onInput={(e) => w.editTitle(id, { value: e.currentTarget.value })}
        onBlur={(e) => submit(e.currentTarget.value, false)}
        onKeyDown={(e) => {
          if (draft?.saving || composingKey(e.nativeEvent)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            submit(e.currentTarget.value, true);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.value = "";
            w.editTitle(id);
            c.view?.focus();
          }
        }}
      />
      {draft?.error && (
        <p role="alert" {...stylex.props(ui.tip, ui.danger, s.failure)}>
          {draft.error}
        </p>
      )}
    </div>
  );
}

// On phones the Notes header unmounts while Journal is open. Keep the draft
// for that rename only. Cancel, save or closing its split releases the key.
const renames = new WeakMap<Naming, { value: string; links: boolean }>();

export function RenameTitle({ c, naming }: { c: Controller; naming: Naming }) {
  const { entry } = naming;
  const leaf = entry.path.split("/").at(-1)!;
  const mobile = c.w.state.mobile;
  const stem = entry.kind === "note" ? displayName(leaf) : leaf;
  const suffix = leaf.slice(stem.length);
  const [value, setValue] = useState(() => renames.get(naming)?.value ?? stem);
  const [links, update] = useState(() => renames.get(naming)?.links ?? !!c.w.vault.replica);
  useLayoutEffect(() => {
    renames.set(naming, { value, links });
  }, [naming, value, links]);
  const [error, fail] = useState("");
  const [saving, pending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [impact, count] = useState<number>();
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    // Attachments retain a visible, editable extension. Typing replaces only the stem.
    const dot = entry.kind === "note" ? -1 : leaf.lastIndexOf(".");
    input.current?.setSelectionRange(0, dot > 0 ? dot : leaf.length);
  }, [naming, entry.kind, leaf]);
  useEffect(() => {
    let active = true;
    void c.related(entry, false).then(
      (items) => {
        if (active)
          count(
            new Set(items.filter((i) => i.destination).map((i) => i.sourceId + "/" + i.from)).size,
          );
      },
      () => {
        if (active) count(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [c, entry]);
  const save = async (returnFocus: boolean) => {
    if (busy.current || c.w.state.naming !== naming) return;
    const name = value.trim();
    busy.current = true;
    try {
      if (name !== stem) {
        if (!name) throw Error("Enter a name.");
        if (/[\\/]/.test(name)) throw Error("Use Move to folder to change the location.");
        const file =
          suffix && name.toLowerCase().endsWith(suffix.toLowerCase())
            ? name.slice(0, -suffix.length)
            : name;
        const path = validPath(join(directory(entry.path), file + suffix));
        pending(true);
        await c.nameFile(entry, path, links);
      }
      if (c.w.state.naming === naming) {
        if (returnFocus && !c.w.state.layer) c.finishNaming();
        else c.w.update({ naming: undefined });
      }
    } catch (e) {
      busy.current = false;
      if (c.w.state.naming !== naming) return c.w.error(e);
      pending(false);
      fail(reason(e));
    }
  };
  const other = entry.id !== c.w.active;
  const showLinks = !!c.w.vault.replica && impact !== 0;
  return (
    <form
      {...stylex.props(ui.fill, s.title, ui.row)}
      onSubmit={(e) => {
        e.preventDefault();
        void save(true);
      }}
      onBlur={(e) => {
        const next = e.relatedTarget;
        if (e.currentTarget.contains(next)) return;
        const pane = next instanceof Element ? next.closest("[data-pane]") : null;
        if (pane && pane.getAttribute("data-pane") !== naming.pane) return;
        if (!mobile && next && !other && !error) void save(false);
      }}
    >
      {mobile && (
        <button
          type="button"
          aria-label="Cancel rename"
          disabled={saving}
          onClick={c.finishNaming}
          {...stylex.props(s.touchAction)}
        >
          <X size={20} aria-hidden />
        </button>
      )}
      <div {...stylex.props(ui.fill, s.editing)}>
        <input
          ref={input}
          aria-label="Filename"
          aria-invalid={!!error}
          autoComplete="off"
          spellCheck={false}
          readOnly={saving}
          {...stylex.props(s.input, showLinks && s.linked)}
          value={value}
          onChange={(e) => {
            setValue(e.currentTarget.value);
            fail("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && composingKey(e.nativeEvent)) e.preventDefault();
          }}
        />
        {showLinks && (
          <button
            type="button"
            role="checkbox"
            aria-checked={links}
            aria-label="Update links to this file"
            data-hint={links ? "Update links to this file" : "Leave links unchanged"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => update(!links)}
            disabled={saving}
            {...stylex.props(s.linkControl, !links && s.unlinked)}
          >
            {links ? <Link2 size={16} aria-hidden /> : <Link2Off size={16} aria-hidden />}
            {impact !== undefined && impact < 100 && <span>{impact}</span>}
          </button>
        )}
      </div>
      {mobile && (
        <button
          type="submit"
          aria-label="Save name"
          disabled={saving}
          {...stylex.props(s.touchAction, s.confirm)}
        >
          <Check size={21} aria-hidden />
        </button>
      )}
      {(error || other) && (
        <div {...stylex.props(ui.tip, s.meta)}>
          {other && <div {...stylex.props(ui.truncate)}>{join(directory(entry.path), stem)}</div>}
          {error && (
            <div role="alert" {...stylex.props(ui.danger)}>
              {error}
            </div>
          )}
        </div>
      )}
    </form>
  );
}
