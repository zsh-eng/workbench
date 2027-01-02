import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronRight, Folder, X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { Button, Icon, ui } from "../design/ui";
import { composingKey } from "../design/platform";
import { directory, notePath, validPath } from "../vault/records";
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
    ":focus": { backgroundColor: t.panel },
    "@media(pointer:coarse)": { fontSize: 16, height: 44 },
  },
  failure: {
    position: "absolute",
    top: "100%",
    insetInline: 0,
    backgroundColor: t.canvas,
    padding: 5,
    textAlign: "center",
  },
  form: {
    gap: 8,
    paddingInline: 14,
    paddingBlock: 10,
    backgroundColor: t.canvas,
    borderBottom: "1px solid var(--line)",
    maxHeight: "75%",
    flexShrink: 0,
    fontSize: d.ui,
    overflow: "auto",
    "@media(pointer:coarse)": { paddingTop: "calc(env(safe-area-inset-top) + 8px)" },
  },
  field: { minWidth: 0, "@media(pointer:coarse)": { fontSize: 16, minHeight: 44 } },
  name: { fontWeight: 550 },
  box: { appearance: "auto", width: 16, height: 16, accentColor: t.accent },
  choices: { gap: 6, flexWrap: "wrap" },
  check: { gap: 6, minHeight: 30, "@media(pointer:coarse)": { minHeight: 44 } },
  grow: { flexGrow: 1 },
  folder: { maxHeight: "min(224px,30dvh)", flexShrink: 0 },
  crumb: { gap: 3, flexWrap: "wrap" },
  part: {
    paddingInline: 4,
    minWidth: 0,
    maxWidth: "100%",
    justifyContent: "start",
    "@media(pointer:coarse)": { minHeight: 44 },
  },
  save: { minHeight: 30, "@media(pointer:coarse)": { minHeight: 44 } },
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

export function FileName({ c, naming }: { c: Controller; naming: Naming }) {
  const { kind, entry } = naming;
  const moving = kind === "move";
  const leaf = entry.path.split("/").at(-1)!;
  const [value, setValue] = useState(moving ? "" : leaf);
  const [path, go] = useState("");
  const [links, update] = useState(!!c.w.vault.replica);
  const [impact, count] = useState<number>();
  const [error, fail] = useState("");
  const [saving, pending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const segments = path.split("/").filter(Boolean);
  let folder = c.w.fileTree(c.w.state.topology);
  for (const part of segments)
    folder = folder.folders.get(part) ?? { path: "", rows: [], folders: new Map() };
  const visit = (next: string) => {
    go(next);
    setValue("");
    fail("");
  };
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    const dot = leaf.lastIndexOf(".");
    if (!moving) input.current?.setSelectionRange(0, dot > 0 ? dot : leaf.length);
  }, [leaf, moving]);
  useEffect(() => {
    let active = true;
    void c.related(entry, moving).then(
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
  }, [c, entry, moving]);
  const save = async () => {
    const name = value.trim();
    if (name.includes("/") || name.includes("\\"))
      throw Error(moving ? "Enter one folder name." : "Use Move to folder to change the location.");
    if (!moving && !name) throw Error("Enter a filename.");
    const file = moving
      ? join(name ? join(path, name) : path, leaf)
      : join(directory(entry.path), name);
    const dest = entry.kind === "note" ? notePath(file) : validPath(file);
    await c.nameFile(entry, dest, links);
    if (c.w.state.naming === naming) c.finishNaming();
  };
  return (
    <form
      {...stylex.props(ui.col, s.form)}
      aria-label={moving ? "Move to folder" : "Rename"}
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        pending(true);
        void save().catch((e) => {
          pending(false);
          fail(reason(e));
        });
      }}
    >
      <div {...stylex.props(ui.row)}>
        <div {...stylex.props(ui.fill, ui.truncate, s.name)}>
          {moving ? "Move " : "Rename "}
          {entry.path}
        </div>
        <Icon label="Cancel" icon={X} onClick={c.finishNaming} />
      </div>
      {moving && (
        <>
          <nav aria-label="Destination" {...stylex.props(ui.row, s.crumb)}>
            {[c.w.profile.name, ...segments].map((segment, i) => (
              <Button key={i} xstyle={s.part} onClick={() => visit(segments.slice(0, i).join("/"))}>
                {i > 0 && <ChevronRight size={14} aria-hidden />}
                <span {...stylex.props(ui.truncate)}>{segment}</span>
              </Button>
            ))}
          </nav>
          {!!folder.folders.size && (
            <div {...stylex.props(ui.scroll, s.folder)}>
              {Array.from(folder.folders, ([name, child]) => (
                <Button key={name} xstyle={[ui.listItem, s.part]} onClick={() => visit(child.path)}>
                  <Folder size={16} aria-hidden />
                  <span {...stylex.props(ui.truncate)}>{name}</span>
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      <input
        ref={input}
        aria-label={moving ? "New folder" : "Filename"}
        placeholder={moving ? "New folder (optional)" : "Filename"}
        {...stylex.props(ui.field, s.field)}
        value={value}
        onChange={(e) => {
          setValue(e.currentTarget.value);
          fail("");
        }}
        spellCheck={false}
        autoComplete="off"
      />
      <div {...stylex.props(ui.row, s.choices)}>
        {c.w.vault.replica && (
          <label {...stylex.props(ui.row, s.check)}>
            <input
              type="checkbox"
              {...stylex.props(s.box)}
              checked={links}
              onChange={(e) => update(e.currentTarget.checked)}
            />
            Update links to this file
          </label>
        )}
        <span {...stylex.props(ui.tip, s.grow)}>
          {!links
            ? "Links may break."
            : impact === undefined
              ? "Checking links…"
              : impact + " linked " + (impact === 1 ? "reference" : "references")}
        </span>
        <Button type="submit" xstyle={[ui.primary, s.save]} disabled={saving}>
          {moving ? "Move here" : "Save"}
        </Button>
      </div>
      {error && (
        <p role="alert" {...stylex.props(ui.tip, ui.danger)}>
          {error}
        </p>
      )}
    </form>
  );
}
