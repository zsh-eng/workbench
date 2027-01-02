import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import * as stylex from "@stylexjs/stylex";
import { Folder, FolderPlus, Search, X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { composingKey } from "../design/platform";
import { Icon, Keys, ui } from "../design/ui";
import { prepare, queryPlan, rank } from "../search/query";
import { fold, sourceSpan } from "../search/text";
import { directory, pathKey, validPath } from "../vault/records";
import type { Controller } from "./controller";
import { selectionVisible } from "./search-selection";
import type { Naming, Workspace } from "./workspace";

const s = stylex.create({
  dialog: {
    position: "fixed",
    insetInline: 0,
    top: "min(14dvh,104px)",
    bottom: "auto",
    marginInline: "auto",
    marginBlock: 0,
    padding: 0,
    border: "none",
    outlineStyle: "none",
    overflow: "hidden",
    width: "min(620px,calc(100vw - 28px))",
    maxWidth: "100%",
    maxHeight: "calc(var(--screen,100dvh) - min(14dvh,104px) - 20px)",
    height: "calc(114px + 10 * var(--palette-row))",
    "--palette-row": d.row,
    "@media(pointer:coarse)": { "--palette-row": "47px" },
    color: t.ink,
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    borderRadius: d.xl,
    "::backdrop": { backgroundColor: t.shade, opacity: 0.6 },
  },
  screen: {
    top: "var(--keyboard-offset,0px)",
    height: "var(--screen,100dvh)",
    maxHeight: "none",
    width: "100%",
    backgroundColor: t.canvas,
    borderRadius: 0,
    boxShadow: "none",
    paddingTop: "env(safe-area-inset-top)",
    paddingBottom: "env(safe-area-inset-bottom)",
    paddingLeft: "env(safe-area-inset-left)",
    paddingRight: "env(safe-area-inset-right)",
  },
  body: { height: "100%" },
  head: {
    height: 46,
    flexShrink: 0,
    paddingInlineStart: 16,
    paddingInlineEnd: 8,
    color: t.faint,
    gap: 8,
    borderBottom: "1px solid var(--border)",
  },
  phoneHead: { height: 66, paddingInline: 16, borderBottomWidth: 0 },
  well: { height: "100%", gap: 8 },
  phoneWell: {
    height: 44,
    backgroundColor: t.hover,
    borderRadius: 24,
    paddingInlineStart: 13,
    paddingInlineEnd: 5,
    color: t.muted,
  },
  input: {
    height: "100%",
    outlineStyle: "none",
    fontSize: "15px",
    color: t.ink,
    caretColor: t.accent,
    letterSpacing: "-.015em",
  },
  phoneInput: { fontSize: "17px" },
  dismiss: { width: 44, height: 44, borderRadius: 24, backgroundColor: t.hover, color: t.ink },
  clear: { width: 44, height: 44 },
  source: {
    paddingInline: 16,
    height: 28,
    flexShrink: 0,
    color: t.faint,
    fontSize: d.small,
    fontWeight: 500,
  },
  phoneSource: { fontSize: "14px", height: 34, paddingInline: 22 },
  list: { paddingInline: 6, paddingBottom: 6, scrollPaddingBlock: 6, overflowX: "hidden" },
  option: {
    gap: 8,
    paddingInline: 10,
    minHeight: "var(--palette-row)",
    borderRadius: d.m,
    fontWeight: 500,
    contentVisibility: "auto",
    containIntrinsicBlockSize: "auto 0px",
  },
  phoneOption: {
    minHeight: 51,
    paddingInline: 16,
    borderRadius: 13,
    fontSize: "16px",
    gap: 14,
    "@media (pointer:coarse)": { minHeight: 51, fontSize: "16px" },
  },
  active: {
    backgroundColor: { default: t.accentSoft, ":hover": t.accentSoft },
    "@media(forced-colors:active)": { outline: "2px solid Highlight", outlineOffset: -2 },
  },
  symbol: { flexShrink: 0, color: t.muted },
  match: { color: t.ink, backgroundColor: t.hit, borderRadius: 2 },
  tail: { direction: "rtl", textAlign: "left" },
  footer: {
    flexShrink: 0,
    paddingInline: 14,
    gap: 9,
    minHeight: 34,
    backgroundColor: t.panel,
    borderTop: "1px solid var(--border)",
    fontSize: d.small,
    color: t.muted,
    "@media(pointer:coarse)": { minHeight: 48 },
  },
  phoneFooter: { minHeight: 48, fontSize: "14px", flexWrap: "wrap", columnGap: 12, rowGap: 2 },
  label: { gap: 7, minHeight: 30, "@media(pointer:coarse)": { minHeight: 44 } },
  check: { width: 15, height: 15, appearance: "auto", accentColor: t.accent },
  action: {
    color: t.ink,
    gap: 7,
    fontWeight: 500,
    borderRadius: d.s,
    padding: "3px 6px",
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  error: { paddingInline: 16, paddingBlock: 8 },
});

type Choice = { path: string; create?: boolean };
type Draft = { query: string; links: boolean; selected?: string };
// Retain only this window's unfinished requests. A successful move, or
// cancelling explicitly with Escape, retires the saved choice.
const drafts = new WeakMap<Controller, Map<string, Draft>>();
const rootLabel = "Vault root";
const batch = 60;

function destinations(tree: ReturnType<Workspace["fileTree"]>, current: string) {
  // Folders have no Markdown body. Reuse Quick Open's ranking without
  // parsing or indexing a second copy of the files inside the folders.
  const empty = prepare({ id: "", path: "", text: "", updatedAt: 0 });
  const folders: (typeof empty)[] = [];
  const paths = new Set<string>();
  const collect = (node: typeof tree) => {
    const { path } = node;
    paths.add(pathKey(path));
    if (path !== current) {
      const fullPath = fold(path || rootLabel);
      folders.push({
        ...empty,
        id: path,
        path,
        fullPath,
        name: fullPath.slice(fullPath.lastIndexOf("/") + 1),
      });
    }
    for (const child of node.folders.values()) collect(child);
  };
  collect(tree);
  return { folders, paths };
}

function results(index: ReturnType<typeof destinations>, query: string) {
  const text = query.trim().replace(/\/$/, "");
  const plan = queryPlan(text, { mode: "open" });
  const exact = pathKey(text);
  const rows: Choice[] =
    query.trim() === "/"
      ? index.folders.filter((row) => !row.path)
      : !text
        ? index.folders
        : index.folders
            .flatMap((row) => {
              // A complete path wins over a same-named folder deeper in the vault.
              const score = pathKey(row.path) === exact ? Infinity : rank(row, plan)?.score;
              return score !== undefined ? [{ row, score }] : [];
            })
            .sort((a, b) => b.score - a.score)
            .map((match) => match.row);
  // Never propose a new spelling of a folder already in this vault.
  if (text && !index.paths.has(exact)) rows.push({ path: text, create: true });
  return { rows, needles: plan.needles };
}

function highlight(path: string, terms: string[]) {
  const text = fold(path);
  const positions = new Set<number>();
  for (const term of terms) {
    const start = text.indexOf(term);
    if (start >= 0) {
      for (let i = start; i < start + term.length; i++) positions.add(i);
    } else {
      let at = -1;
      for (const ch of term) {
        at = text.indexOf(ch, at + 1);
        if (at < 0) break;
        positions.add(at);
      }
    }
  }
  const parts = [];
  let end = 0;
  for (let i = 0; i < text.length; i++) {
    if (!positions.has(i)) continue;
    const first = i;
    while (positions.has(i + 1)) i++;
    const span = sourceSpan(path, first, i - first + 1);
    if (span.to <= end) continue;
    parts.push(
      path.slice(end, span.from),
      <mark key={span.from} {...stylex.props(s.match)}>
        {path.slice(span.from, span.to)}
      </mark>,
    );
    end = span.to;
  }
  parts.push(path.slice(end));
  return parts;
}

const Destination = memo(function Destination({
  row,
  terms,
  mobile,
}: {
  row: Choice;
  terms: string[];
  mobile: boolean;
}) {
  const Symbol = row.create ? FolderPlus : Folder;
  const title = row.path || rootLabel;
  return (
    <>
      <Symbol size={mobile ? 21 : 16} aria-hidden {...stylex.props(s.symbol)} />
      <span {...stylex.props(ui.truncate, s.tail)}>
        <bdi>{row.create ? "Create folder " + title : highlight(title, terms)}</bdi>
      </span>
    </>
  );
});

export function Move({ c, naming }: { c: Controller; naming: Naming }) {
  const { entry } = naming;
  const { mobile, topology } = c.w.state;
  const folder = directory(entry.path);
  const file = entry.path.split("/").at(-1)!;
  const prefix = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft>(
    () => drafts.get(c)?.get(entry.id) ?? { query: "", links: !!c.w.vault.replica },
  );
  const { query, links, selected } = draft;
  const [impact, count] = useState<number>();
  const [problem, fail] = useState("");
  const [saving, pending] = useState(false);
  const [limit, extend] = useState(batch);
  const tree = c.w.fileTree(topology);
  const index = useMemo(() => destinations(tree, folder), [tree, folder]);
  const { rows, needles } = useMemo(() => results(index, query), [index, query]);
  const active = Math.max(
    0,
    rows.findIndex((row) => row.path === selected),
  );
  const choice = rows[active];
  const update = (next: Draft) => {
    setDraft(next);
    fail("");
    const cache = drafts.get(c) ?? new Map<string, Draft>();
    cache.set(entry.id, next);
    drafts.set(c, cache);
  };
  const change = (value: string) => {
    update({ query: value, links });
    extend(batch);
    if (list.current) list.current.scrollTop = 0;
  };
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    input.current?.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, query, mobile]);
  useEffect(() => {
    let live = true;
    void c.related(entry, true).then(
      (hits) => {
        if (live)
          count(
            new Set(
              hits.filter((hit) => hit.destination).map((hit) => hit.sourceId + "/" + hit.from),
            ).size,
          );
      },
      () => {
        if (live) count(-1);
      },
    );
    return () => {
      live = false;
    };
  }, [c, entry]);
  const move = async (row: Choice) => {
    if (saving || c.w.state.naming !== naming) return;
    pending(true);
    try {
      const path = validPath(row.path ? row.path + "/" + file : file);
      await c.nameFile(entry, path, links);
      drafts.get(c)?.delete(entry.id);
      if (c.w.state.naming === naming) c.finishNaming();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn’t move this file.";
      if (c.w.state.naming !== naming) return c.w.error(e);
      fail(message);
      pending(false);
      input.current?.focus({ preventScroll: true });
    }
  };
  const activate = () => {
    if (choice && selectionVisible(list.current)) void move(choice);
  };
  const keydown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composingKey(e.nativeEvent)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) activate();
      return;
    }
    const n = rows.length;
    if (!n || saving) return;
    let i = active;
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) i = (i + 1) % n;
    else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) i = (i + n - 1) % n;
    else if (e.key === "PageDown") i = Math.min(n - 1, i + 8);
    else if (e.key === "PageUp") i = Math.max(0, i - 8);
    else return;
    e.preventDefault();
    update({ ...draft, selected: rows[i].path });
  };
  return createPortal(
    <dialog
      ref={dialog}
      data-capture=""
      aria-label="Move to folder"
      {...stylex.props(s.dialog, mobile && s.screen)}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) c.finishNaming();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || composingKey(e.nativeEvent)) return;
        e.preventDefault();
        if (saving) return;
        drafts.get(c)?.delete(entry.id);
        c.finishNaming();
      }}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget || saving) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          c.finishNaming();
      }}
    >
      <section {...stylex.props(ui.col, s.body)}>
        <header {...stylex.props(ui.row, s.head, mobile && s.phoneHead)}>
          <div {...stylex.props(ui.row, ui.fill, s.well, mobile && s.phoneWell)}>
            <Search size={mobile ? 19 : 16} aria-hidden />
            <input
              ref={input}
              {...stylex.props(ui.fill, s.input, mobile && s.phoneInput)}
              role="combobox"
              aria-label="Search folders"
              placeholder="Search folders or type a new path…"
              aria-expanded={true}
              aria-controls={prefix}
              aria-activedescendant={choice ? prefix + active : undefined}
              value={query}
              readOnly={saving}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              enterKeyHint="go"
              onKeyDown={keydown}
              onChange={(e) => change(e.currentTarget.value)}
            />
            {mobile && query && (
              <Icon
                label="Clear"
                icon={X}
                xstyle={s.clear}
                disabled={saving}
                onClick={() => {
                  change("");
                  input.current?.focus();
                }}
              />
            )}
          </div>
          <Icon
            label="Close"
            icon={X}
            size={mobile ? 21 : 16}
            xstyle={mobile && s.dismiss}
            disabled={saving}
            onClick={c.finishNaming}
          />
        </header>
        <div {...stylex.props(ui.row, s.source, mobile && s.phoneSource)}>
          <span {...stylex.props(ui.truncate)} title={entry.path}>
            Move {entry.path} to
          </span>
        </div>
        <div
          role="listbox"
          aria-label="Folders"
          id={prefix}
          ref={list}
          {...stylex.props(ui.fill, ui.scroll, s.list)}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (limit < rows.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 300)
              extend(limit + batch);
          }}
        >
          {rows.slice(0, Math.max(limit, active + 1)).map((row, i) => (
            <button
              key={row.path}
              type="button"
              role="option"
              id={prefix + i}
              tabIndex={-1}
              aria-selected={active === i}
              aria-label={row.create ? "Create folder " + row.path : row.path || rootLabel}
              aria-posinset={i + 1}
              aria-setsize={rows.length}
              title={row.path || rootLabel}
              disabled={saving}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void move(row)}
              {...stylex.props(
                ui.listItem,
                s.option,
                mobile && s.phoneOption,
                active === i && s.active,
              )}
            >
              <Destination row={row} terms={needles} mobile={mobile} />
            </button>
          ))}
          {!rows.length && (
            <p role="status" {...stylex.props(ui.empty)}>
              Type a new folder name to move this file.
            </p>
          )}
        </div>
        {problem && (
          <p role="alert" {...stylex.props(ui.tip, ui.danger, s.error)}>
            {problem}
          </p>
        )}
        <footer {...stylex.props(ui.row, s.footer, mobile && s.phoneFooter)}>
          {c.w.vault.replica && (
            <label {...stylex.props(ui.row, s.label)}>
              <input
                type="checkbox"
                aria-label="Update links to this file"
                checked={links}
                disabled={saving}
                onChange={() => update({ ...draft, links: !links })}
                {...stylex.props(s.check)}
              />
              Update links
            </label>
          )}
          <span {...stylex.props(ui.fill)}>
            {!links
              ? "Links may break."
              : impact === undefined
                ? "Checking links…"
                : impact < 0
                  ? "Link count unavailable"
                  : impact + " linked " + (impact === 1 ? "reference" : "references")}
          </span>
          {!mobile && (
            <button
              {...stylex.props(ui.row, s.action)}
              onClick={activate}
              disabled={saving || !choice}
            >
              {choice?.create ? "Create and move" : "Move"}
              <Keys caps chord="Enter" />
            </button>
          )}
        </footer>
      </section>
    </dialog>,
    document.querySelector("#app > [data-platform]")!,
  );
}
