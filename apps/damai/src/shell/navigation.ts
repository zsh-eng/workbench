import { positions, saveView } from "./viewStorage";
import { PdfPositions } from "./pdfPositions";
import { UndoMemory } from "../editor/undo";
import { editOnPhone } from "../editor/phone-writing";
import { EditorView } from "@codemirror/view";
import { StateEffect, type ChangeDesc, type ChangeSet, type Text } from "@codemirror/state";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { destination, external, stem } from "../search/links";
import { displayName, directory, newNote, notePath } from "../vault/records";
import type { Entry } from "../vault/types";
import type { NoteMetadata, SearchHit, Span } from "../search/types";
import {
  active,
  clean,
  closePane,
  closeTab,
  duplicateTab,
  fileIn,
  selectTab,
  tabIn,
  type Tab,
  drop,
  focus,
  openTab,
  reopenTab,
  panes,
  split,
  travel,
  zoom,
  MAX_PANES,
  type Box,
  type Layout,
  type Side,
} from "./layout";
import type { Mode, Workspace } from "./workspace";

type Seek = { from: number; to?: number; indexed?: false } | (Span & { indexed: true });

// A match must survive as one uninterrupted run of original characters.
// Insertions on either boundary move the hit without extending it.
function projectHit({ from, to }: Span, edits?: ChangeDesc): Seek | undefined {
  if (!edits) return { from, to, indexed: true };
  let seek: Seek | undefined;
  edits.iterGaps((before, after, length) => {
    if (before <= from && to <= before + length) {
      const delta = after - before;
      seek = { from: from + delta, to: to + delta, indexed: true };
    }
  });
  return seek;
}
type Position = {
  size?: number;
  file?: string;
  snapshot?: ReturnType<EditorView["scrollSnapshot"]>;
  line?: number;
  offset?: number;
  anchor: number;
  head: number;
  scroll: number;
  left: number;
};
type Arrival = { file: string; tab: string; seek?: Seek; focus?: boolean | "resume" };
export const pulse = StateEffect.define<Seek>();
function getPosition(view: EditorView, file: string): Position {
  const { anchor, head } = view.state.selection.main;
  const snapshot = view.scrollDOM.scrollTop ? view.scrollSnapshot() : undefined;
  return {
    anchor,
    head,
    size: view.state.doc.length,
    file,
    scroll: view.scrollDOM.scrollTop,
    left: view.scrollDOM.scrollLeft,
    snapshot,
    line: snapshot?.value.range.head,
    offset: snapshot?.value.yMargin,
  };
}
// All entry points use the same allow-list. On a native shell the web
// view cannot navigate away from its local origin.
export async function openWebsite(target: string, notify: (reason: string) => void) {
  if (!/^https?:\/\//i.test(target) || !URL.canParse(target)) {
    notify("Only local files and web links can be opened.");
    return;
  }
  const url = new URL(target);
  if (!url.hostname || url.username || url.password || url.href.length > 8192) {
    notify("This link can’t be opened.");
    return;
  }
  if (window.damaiNative) {
    try {
      if (await window.damaiNative.openWeb?.(url.href)) return;
    } catch {
      /* The web view stays on the offline app. */
    }
    notify("Unable to open this link.");
  } else window.open(url.href, "_blank", "noopener,noreferrer");
}

export class Navigation {
  readonly pdfPositions: PdfPositions;
  readonly undoMemory = new UndoMemory();
  private transferred = new WeakSet<EditorView>();
  parkUndo(pane: string, tab: string, view: EditorView, file: string) {
    if (!this.transferred.delete(view)) this.undoMemory.remember(pane, tab, view.state, file);
  }
  readonly views = new Map<string, { file: string; tab: string; view: EditorView }>();
  readonly positions = new Map<string, Position>();
  protected boxes: Box[] = [];
  setBoxes(next: Box[]) {
    this.boxes = next;
  }
  private closed: { pane: string; tab: Tab }[] = [];
  private pending = new Map<string, Arrival>();
  private positionKey: string;
  constructor(readonly w: Workspace) {
    this.pdfPositions = new PdfPositions(w.vault.key);
    this.positionKey = "damai.carets." + w.vault.key;
    const valid = (pos: Position) =>
      !!pos && [pos.anchor, pos.head, pos.scroll, pos.left].every(Number.isFinite);
    for (const [key, pos] of positions(this.positionKey, 160, valid))
      this.positions.set(key, {
        file: pos.file ?? key.split("/").at(-1),
        anchor: pos.anchor,
        head: pos.head,
        scroll: pos.scroll,
        left: pos.left,
        size: pos.size,
        line:
          typeof pos.line === "number" &&
          Number.isSafeInteger(pos.line) &&
          pos.line >= 0 &&
          pos.line <= (pos.size ?? -1)
            ? pos.line
            : undefined,
        offset: Number.isFinite(pos.offset) ? pos.offset : undefined,
      });
  }
  saveState = () => {
    this.pdfPositions.save();
    for (const [pane, { view, file, tab }] of this.views) this.record(pane, file, tab, view);
    const value = JSON.stringify([...this.positions].slice(-160), (k, v) =>
      k === "snapshot" ? undefined : v,
    );
    saveView(this.positionKey, value);
  };
  record(pane: string, file: string, tab: string, view: EditorView) {
    const pos = getPosition(view, file);
    for (const key of [pane + "/" + tab, file]) {
      this.positions.delete(key);
      this.positions.set(key, pos);
    }
    if (this.positions.size > 300)
      for (const k of [...this.positions.keys()].slice(0, 90)) this.positions.delete(k);
  }
  initial(pane: string, file: string, tab: string) {
    return this.positions.get(pane + "/" + tab) ?? this.positions.get(file);
  }
  protected remapPositions(file: string, changes: ChangeSet) {
    // An edit or pull can land between choosing the row and its reveal frame.
    for (const next of this.pending.values())
      if (next.file === file && next.seek?.indexed) next.seek = projectHit(next.seek, changes);
    // The same reading position is also the fallback for a new split.
    // Map shared objects exactly once. Persistent entries can predate a
    // buffer eviction, so clip them to the old document before mapping.
    const seen = new Set<Position>();
    for (const pos of this.positions.values()) {
      if (pos.file !== file || seen.has(pos)) continue;
      seen.add(pos);
      const { anchor, head } = pos;
      const a = changes.mapPos(
        Math.max(0, Math.min(anchor, changes.length)),
        anchor < head ? 1 : -1,
      );
      const b =
        anchor === head
          ? a
          : changes.mapPos(Math.max(0, Math.min(head, changes.length)), head < anchor ? 1 : -1);
      pos.head = b;
      pos.anchor = (a - b) * (anchor - head) < 0 ? b : a;
      pos.snapshot = pos.size === changes.length ? pos.snapshot?.map(changes) : undefined;
      // The effect lives only in memory. Persist its reading anchor too,
      // so a reload after an edit above it keeps the same line in view.
      if (pos.line !== undefined)
        pos.line = pos.size === changes.length ? changes.mapPos(pos.line, 1) : undefined;
      pos.size = changes.newLength;
    }
  }
  get view() {
    return this.views.get(this.w.state.layout.focused)?.view;
  }
  register(pane: string, file: string, tab: string, view: EditorView) {
    this.views.set(pane, { file, tab, view });
    const next = this.pending.get(pane);
    if (next && next.file === file && next.tab === tab) this.arrive(pane, next);
    return () => {
      this.record(pane, file, tab, view);
      if (this.views.get(pane)?.view === view) this.views.delete(pane);
    };
  }
  // A slow note can finish opening after the user has moved into search.
  // Keep its pending seek, but let the new keyboard target retain focus.
  protected keepFocus() {
    const next = this.pending.get(this.w.state.layout.focused);
    if (next) next.focus = false;
  }
  private arrive(pane: string, next: Arrival) {
    requestAnimationFrame(() => {
      if (this.pending.get(pane) !== next) return;
      const info = this.views.get(pane);
      if (!info || info.file !== next.file || info.tab !== next.tab) return;
      this.pending.delete(pane);
      const { view } = info;
      if (next.focus && document.activeElement?.matches('input[aria-label="New note"]')) return;
      if (next.seek) {
        const { anchor: from, head: to } = safeSelection(
          view.state.doc,
          next.seek.from,
          next.seek.to,
        );
        view.dispatch({
          selection: { anchor: from },
          effects: [EditorView.scrollIntoView(from, { y: "center" }), pulse.of({ from, to })],
        });
      }
      // Restoring Vim should never take focus back from a newer interaction.
      const { mobile, journal, settings, drawer, vaultSearch } = this.w.state;
      if (
        journal ||
        (next.focus === "resume" &&
          (mobile ||
            drawer ||
            vaultSearch ||
            settings.reading ||
            !settings.vim ||
            document.activeElement !== document.body))
      )
        return;
      // A Tab can reach a link or widget before this frame. Respect that
      // focus instead of moving it back to the editor after the command.
      if (
        (next.focus ?? !this.w.state.mobile) &&
        !this.w.state.layer &&
        this.w.state.naming?.pane !== pane &&
        this.w.state.layout.focused === pane &&
        !view.dom.contains(view.dom.ownerDocument.activeElement)
      ) {
        // Only explicit keyboard requests (new notes) should start a writing
        // session. A wide phone in landscape may otherwise autofocus on visit.
        if (next.focus === true && editOnPhone(view)) return;
        view.focus();
      }
    });
  }
  protected resumeVim() {
    const { layout, settings, mobile } = this.w.state;
    if (!mobile && settings.vim && !settings.reading && !this.pending.has(layout.focused))
      this.bring(layout, undefined, "resume");
  }
  bring(layout: Layout, seek?: Seek, focus?: Arrival["focus"]) {
    const file = fileIn(active(layout));
    if (this.w.entry(file)?.kind !== "note") return;
    const next = { file, tab: active(layout).current, seek, focus };
    this.pending.set(layout.focused, next);
    this.arrive(layout.focused, next);
  }
  beginNote(folder = "", target?: string) {
    const { w } = this;
    const prefix = folder ? folder + "/" : "";
    let path = target ? notePath(target) : prefix + "Untitled.md";
    const occupied = () =>
      w.vault.conflicts(path) ||
      Array.from(w.provisional.values()).some((item) => item.path === path);
    for (let dir = folder; dir; dir = directory(dir))
      if (w.vault.byPath(dir)) throw Error("This folder is no longer available.");
    if (target && occupied()) throw Error("A file or folder already uses this path.");
    for (let i = 2; occupied(); i++) path = prefix + "Untitled " + i + ".md";
    const entry = newNote(path, "", w.vault.actor);
    w.provisional.set(entry.id, entry);
    if (w.state.settings.reading) w.settings({ reading: false });
    this.open(entry.id, { keyboard: true });
  }
  protected visit(layout: Layout, seek?: Seek, keyboard?: boolean) {
    // Leaving a fresh, untouched note drops only that tab. A pending
    // checkpoint already owns its journal, even on an immediate Back.
    for (const [id, entry] of this.w.provisional) {
      if (panes(layout.root).some((p) => fileIn(p) === id) || this.w.documents.get(entry).busy)
        continue;
      if (this.w.titleDraft(id)?.saving) continue;
      this.w.provisional.delete(id);
      this.w.editTitle(id);
      layout = clean(layout, (key) => key !== id);
    }
    const file = fileIn(active(layout));
    if (file !== this.mobileSearch?.file) this.mobileSearch = undefined;
    const recents = file
      ? [file, ...this.w.state.recents.filter((x) => x !== file).slice(0, 49)]
      : this.w.state.recents;
    this.w.update({ layout, recents, layer: undefined, drawer: undefined, leader: false });
    this.bring(layout, seek, keyboard);
  }
  private headingRequest = 0;
  private outlines = new WeakMap<Text, Promise<NoteMetadata["headings"]>>();
  // Use one worker parse per immutable draft, even as the user filters the
  // palette. Never parse a large document for every character they type.
  private draftOutline(doc: Text) {
    let task = this.outlines.get(doc);
    if (!task) {
      task = this.w.index.draftHeadings(doc.toString());
      this.outlines.set(doc, task);
      void task.catch(() => this.outlines.delete(doc));
    }
    return task;
  }
  async outline(source: Entry) {
    const buffer = this.w.documents.get(source);
    const { doc } = buffer;
    const headings =
      buffer.pending || buffer.basis !== source
        ? await this.draftOutline(doc)
        : ((await this.w.index.metadata(source.id))?.headings ?? []);
    return { doc, headings };
  }
  async openHeading(source: Entry, heading: Span) {
    const request = ++this.headingRequest;
    const { w } = this;
    const changed = () => w.notify("This heading changed.");
    if (source !== w.current || source.kind !== "note" || source.deleted) return changed();
    const buffer = w.documents.get(source);
    const seek = buffer.basis === source && projectHit(heading, buffer.pending);
    if (!seek) return changed();

    if (buffer.pending) {
      // The normal path uses the saved outline immediately. For an unsaved
      // document, also rule out a prefix or fence that invalidated this row.
      // Never resolve by title. Identical headings can share a page.
      const { layout, layer, drawer, detail } = w.state;
      const focused = document.activeElement;
      const { doc } = buffer;
      const rows = await this.draftOutline(doc);
      if (
        request !== this.headingRequest ||
        w.state.layout !== layout ||
        w.state.layer !== layer ||
        w.state.drawer !== drawer ||
        w.state.detail !== detail ||
        document.activeElement !== focused ||
        buffer.doc !== doc
      )
        return;
      if (!rows.some((row) => row.from === seek.from && row.to === seek.to)) return changed();
    }
    this.open(source.id, { seek });
  }
  openHit(hit: SearchHit, beside: boolean) {
    const side = beside ? "right" : undefined;
    if (hit.to <= hit.from) return this.open(hit.id, { side });
    const entry = this.w.vault.entries.get(hit.id);
    if (!entry || entry.deleted || entry.kind !== "note") return;
    const buffer = this.w.documents.get(entry);
    const seek = buffer.basis === entry && projectHit(hit, buffer.pending);
    if (!seek) return this.w.notify("This match changed.");
    this.open(hit.id, { side, seek });
  }
  open = (
    file: string,
    opts: { pane?: string; tab?: string; side?: Side; seek?: Seek; keyboard?: boolean } = {},
  ) => {
    this.headingRequest++;
    const { state } = this.w,
      entry = this.w.entry(file);
    if (!entry || entry.deleted) {
      this.w.notify("File is in Trash.");
      return;
    }
    if (state.guide) this.w.update({ guide: undefined });
    const target = opts.pane ?? state.layout.focused;
    if (opts.side) {
      const next = split(state.layout, opts.side, file, target);
      if (next === state.layout)
        return this.w.notify("Up to " + MAX_PANES + " panes fit in one window.");
      const info = this.views.get(target);
      const pane = panes(state.layout.root).find((p) => p.id === target);
      const source = opts.tab ?? (pane && fileIn(pane) === file ? pane.current : undefined);
      if (source) {
        this.pdfPositions.copy(target, source, next.focused, active(next).current);
        const pos =
          info?.tab === source && info.file === file
            ? getPosition(info.view, file)
            : this.initial(target, file, source);
        if (pos) this.positions.set(next.focused + "/" + active(next).current, { ...pos });
      }
      this.visit(next, opts.seek, opts.keyboard);
    } else this.visit(openTab(state.layout, file, target), opts.seek, opts.keyboard);
  };
  split(side: Side, id = this.w.active) {
    if (id) this.open(id, { side });
    else this.pick("open");
  }
  focus(pane: string, place = false) {
    const layout = focus(this.w.state.layout, pane);
    if (this.w.state.layout !== layout) this.w.update({ layout });
    if (!place || layout.focused !== pane) return;
    // Keyboard moves must hand off input before the next key, even when
    // the destination has no editor (a PDF, an image or an empty pane).
    const target = active(layout);
    const mounted = this.views.get(pane);
    if (mounted?.tab === target.current && mounted.file === fileIn(target)) {
      mounted.view.focus();
      if (mounted.view.dom.contains(document.activeElement)) {
        this.pending.delete(pane);
        return;
      }
    }
    document
      .querySelector<HTMLElement>('[data-pane-surface="' + CSS.escape(pane) + '"]')
      ?.focus({ preventScroll: true });
    // A newly mounted editor can take over from the surface once ready.
    this.bring(layout);
  }
  selectTab(key: string, id = this.w.pane.id) {
    const { layout } = this.w.state;
    const next = selectTab(layout, key, id);
    if (next !== layout) this.visit(next);
  }
  duplicateTab() {
    const { layout } = this.w.state;
    const source = tabIn(active(layout));
    if (!source) return;
    const next = duplicateTab(layout);
    const view = this.views.get(layout.focused);
    const initial =
      view?.tab === source.id
        ? getPosition(view.view, source.file)
        : this.initial(layout.focused, source.file, source.id);
    this.pdfPositions.copy(layout.focused, source.id, next.focused, active(next).current);
    if (initial) this.positions.set(layout.focused + "/" + active(next).current, { ...initial });
    this.visit(next);
  }
  closeTab = (key = this.w.pane.current, id = this.w.pane.id) => {
    const { layout } = this.w.state;
    if (!key && panes(layout.root).length > 1) return this.closePane(id);
    const pane = panes(layout.root).find((p) => p.id === id);
    const tab = pane && tabIn(pane, key);
    if (!tab) return;
    const next = closeTab(layout, key, id);
    // A delayed :wq may finish after its tab moved or closed. A background
    // close must leave the current pane, editor and any open palette alone.
    if (next === layout) return;
    this.closed = [
      { pane: id, tab },
      ...this.closed.filter((item) => item.pane !== id || item.tab.id !== key).slice(0, 24),
    ];
    if (id === layout.focused && key === this.w.pane.current) this.visit(next);
    else this.w.update({ layout: next });
  };
  protected reopen() {
    const { layout } = this.w.state;
    while (this.closed.length) {
      const { pane, tab } = this.closed.shift()!;
      const file = this.w.vault.entries.get(tab.file);
      if (!file || file.deleted) continue;
      const destination = focus(layout, pane);
      if (destination.focused === pane) return this.visit(reopenTab(destination, tab));
      // Closing the final tab may have removed its pane. Its primary key
      // can already belong to a different view in the remaining pane.
      const next = { file: tab.file, id: crypto.randomUUID() };
      const pos = this.positions.get(pane + "/" + tab.id);
      if (pos) this.positions.set(destination.focused + "/" + next.id, pos);
      this.pdfPositions.copy(pane, tab.id, destination.focused, next.id);
      this.undoMemory.move(pane, tab.id, destination.focused, next.id);
      return this.visit(reopenTab(destination, next));
    }
  }
  closePane(id = this.w.pane.id) {
    this.visit(closePane(this.w.state.layout, id));
  }
  nextTab(delta: number) {
    const { tabs, current } = this.w.pane;
    if (tabs.length)
      this.selectTab(
        tabs[(tabs.findIndex((t) => t.id === current) + delta + tabs.length) % tabs.length].id,
      );
  }
  zoom() {
    this.visit(zoom(this.w.state.layout));
  }
  drop(src: string, dst: string, key: string, where?: Side, copy = false, before?: string) {
    const { layout } = this.w.state;
    const from = panes(layout.root).find((p) => p.id === src);
    const file = from ? tabIn(from, key)?.file : key;
    const entry = file && this.w.vault.entries.get(file);
    if (!entry || entry.deleted) return;
    const next = drop(layout, src, dst, key, where, copy, before);
    if (next === layout) return;
    if (from) {
      const view = this.views.get(src);
      const pos =
        view?.tab === key ? getPosition(view.view, entry.id) : this.initial(src, entry.id, key);
      const target = active(next);
      this.pdfPositions.copy(src, key, next.focused, target.current);
      if (pos) this.positions.set(next.focused + "/" + target.current, { ...pos });
      if (!copy && next.focused !== src) {
        // The outgoing editor is still attached. Transfer its history before
        // the destination mounts, and leave it out of the source's Back stack.
        if (view?.tab === key) {
          this.undoMemory.remember(src, key, view.view.state, entry.id);
          this.transferred.add(view.view);
        }
        this.undoMemory.move(src, key, next.focused, target.current);
      }
    }
    this.visit(next);
  }
  mobileSearch?: { mode: "open" | "search"; query: string; file: string; row: string };
  rememberMobileSearch(search?: Navigation["mobileSearch"]) {
    this.mobileSearch = search;
  }
  travel(dir: "back" | "forward") {
    if (dir === "back" && this.w.state.mobile && this.mobileSearch?.file === this.w.active)
      return this.pick(this.mobileSearch.mode, this.mobileSearch.query);
    if (dir === "back" && !this.w.pane.back.length && this.w.provisional.has(this.w.active))
      return this.closeTab();
    const layout = travel(this.w.state.layout, dir, (id) => {
      const entry = this.w.entry(id);
      return !!entry && !entry.deleted;
    });
    this.visit(layout);
  }
  reconcile() {
    this.w.update({
      layout: clean(this.w.state.layout, (id) => !!this.w.entry(id) && !this.w.entry(id)!.deleted),
    });
  }
  // A palette owns its original target even after focus moves into the
  // search field. An empty string means the tree had no file selected.
  protected get treeFile() {
    const { layer } = this.w.state;
    if (layer?.type === "palette") return layer.treeFile;
    if (layer?.type === "actions") {
      if (layer.kind === "file") return layer.id;
      if (layer.kind === "folder") return "";
    }
    return document.activeElement?.closest<HTMLElement>("[data-tree-file]")?.dataset.treeFile;
  }
  pick(mode: Mode, query?: string, treeFile = this.treeFile) {
    // Segment switches stay in the same UIKit sheet. A command ends its
    // invocation before opening another palette, even if React batches both.
    const { layer } = this.w.state;
    const invocation = layer?.type === "palette" ? layer.invocation : crypto.randomUUID();
    this.w.layer({ type: "palette", mode, query, treeFile, invocation });
  }
  reveal(path: string) {
    const parts = directory(path).split("/").filter(Boolean);
    const { sidebar, mobile } = this.w.state;
    const expanded = new Set(sidebar.expanded);
    for (let i = 1; i <= parts.length; i++) expanded.add(parts.slice(0, i).join("/"));
    this.w.treePosition.reveal = path;
    this.w.update({
      sidebar: { ...sidebar, expanded: [...expanded], open: true },
      vaultSearch: undefined,
      zen: false,
      drawer: mobile ? "left" : undefined,
    });
  }
  async follow(source: Entry, target: string, syntax: "wiki" | "markdown", beside: boolean) {
    if (external.test(target)) return openWebsite(target, (message) => this.w.notify(message));
    const { destination: name, fragment } = destination(target);
    const found = name
      ? await this.w.index.resolve(source.id, target, syntax)
      : { targetId: source.id, reason: null };
    if (!found.targetId) {
      if (found.reason === "outside-vault") this.w.notify("This link points outside the vault.");
      else if (found.reason === "ambiguous") this.pick("open", name);
      else if (syntax === "wiki") this.beginNote("", name);
      else this.w.notify("This file isn’t in the vault.");
      return;
    }
    const meta = fragment ? await this.w.index.metadata(found.targetId) : undefined;
    const key = (s: string) =>
      s
        .replace(/[*_\x60]/g, "")
        .toLowerCase()
        .replace(/[\s-]+/g, "-");
    const heading = meta?.headings.find((h) => key(h.title) === key(fragment));
    let seek = heading ? { from: heading.from, to: heading.to } : undefined;
    if (fragment.startsWith("^")) {
      const text = this.w.vault.entries.get(found.targetId)?.text;
      const row = text?.indexOf(fragment) ?? -1;
      if (row >= 0) seek = { from: (text?.lastIndexOf("\n", row) ?? -1) + 1, to: row };
    }
    this.open(found.targetId, { side: beside ? "right" : undefined, seek });
    if (fragment && !seek) this.w.notify("Opened the note. The heading wasn’t found.");
  }
  // A literal file or a second Markdown suffix can shadow a shortened link.
  protected wikiPath(path: string) {
    const short = path.replace(/\.md$/i, "");
    return short !== path && stem(short) === short && !this.w.vault.byPath(short) ? short : path;
  }
  live(source: Entry) {
    const vault = this.w.vault;
    const current = () => vault.entries.get(source.id) ?? source;
    const picture = (target: string, syntax: "wiki" | "markdown") =>
      vault.images.resolve(current(), target, syntax, (name, except) => vault.byPath(name, except));
    return {
      preview: (el: HTMLImageElement, blob: Blob, name: string) => {
        if (el.isConnected && !this.w.state.layer)
          this.w.layer({
            type: "image",
            source: el,
            origin: el.getBoundingClientRect(),
            name,
            blob,
          });
      },
      imageFrame: (target: string, syntax: "wiki" | "markdown") => {
        const id = picture(target, syntax);
        return id ? vault.images.size(id) : undefined;
      },
      follow: (target: string, syntax: "wiki" | "markdown", beside: boolean) => {
        void this.follow(source, target, syntax, beside).catch(this.w.error);
      },
      embed: async (target: string, syntax: "wiki" | "markdown") => {
        if (external.test(target)) return;
        const id =
          picture(target, syntax) ??
          (await this.w.index.resolve(source.id, target, syntax)).targetId;
        const file = id && vault.entries.get(id);
        if (!file || file.deleted || file.id === source.id) return;
        return file.asset
          ? {
              name: file.path,
              digest: file.asset.digest,
              type: file.asset.type,
              load: async () => {
                const cache = this.w.vault.images,
                  key = file.asset!.digest;
                const cached = cache.recent(key);
                if (cached) return cached;
                const blob = await this.w.vault.read(file);
                if (blob.type.startsWith("image/")) cache.remember(key, blob);
                return blob;
              },
            }
          : { name: displayName(file.path), text: file.text };
      },
      search: async (query: string) =>
        (await this.w.index.search(query, { mode: "open", limit: 16 }))
          .filter((h) => h.id !== source.id)
          .map((h) => ({ name: displayName(h.path), path: this.wikiPath(h.path) })),
      invalidate: (listener: () => void) => {
        // Saving the source text leaves its base path alone. Moving it can
        // retarget every relative embed, including a move back to the start.
        let path = current().path;
        return vault.subscribe((items) => {
          const next = current().path;
          if (path === next && items.every((e) => e.id === source.id)) return;
          path = next;
          listener();
        });
      },
    };
  }
}
