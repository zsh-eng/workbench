import { EditorView } from "@codemirror/view";
import { StateEffect } from "@codemirror/state";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { destination, external, stem } from "../search/links";
import { displayName, directory } from "../vault/records";
import { fileBlob } from "../vault/transfer";
import type { Entry } from "../vault/types";
import {
  active,
  clean,
  closePane,
  closeTab,
  drop,
  focus,
  openTab,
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

type Seek = { from: number; to?: number };
type Position = { anchor: number; head: number; scroll: number; left: number };
type Arrival = { file: string; seek?: Seek; focus: boolean };
export const pulse = StateEffect.define<Seek>();
function getPosition(view: EditorView): Position {
  const { anchor, head } = view.state.selection.main;
  return { anchor, head, scroll: view.scrollDOM.scrollTop, left: view.scrollDOM.scrollLeft };
}
export class Navigation {
  readonly views = new Map<string, { file: string; view: EditorView }>();
  readonly positions = new Map<string, Position>();
  protected boxes: Box[] = [];
  setBoxes(next: Box[]) {
    this.boxes = next;
  }
  protected closed: string[] = [];
  private pending = new Map<string, Arrival>();
  private positionKey: string;
  constructor(readonly w: Workspace) {
    this.positionKey = "damai.carets." + w.vault.key;
    try {
      const values = JSON.parse(localStorage.getItem(this.positionKey) ?? "[]");
      if (Array.isArray(values))
        for (const [key, pos] of values)
          if (pos && [pos.anchor, pos.head, pos.scroll, pos.left].every(Number.isFinite))
            this.positions.set(key, pos);
    } catch {
      /* A missing saved cursor is harmless. */
    }
    window.addEventListener("pagehide", this.saveState);
  }
  saveState = () => {
    for (const [pane, { view, file }] of this.views) this.record(pane, file, view);
    try {
      localStorage.setItem(this.positionKey, JSON.stringify([...this.positions].slice(-160)));
    } catch {
      /* no room */
    }
  };
  record(pane: string, file: string, view: EditorView) {
    const pos = getPosition(view);
    for (const key of [pane + "/" + file, file]) {
      this.positions.delete(key);
      this.positions.set(key, pos);
    }
    if (this.positions.size > 300)
      for (const k of [...this.positions.keys()].slice(0, 90)) this.positions.delete(k);
  }
  initial(pane: string, file: string) {
    return this.positions.get(pane + "/" + file) ?? this.positions.get(file);
  }
  get view() {
    return this.views.get(this.w.state.layout.focused)?.view;
  }
  register(pane: string, file: string, view: EditorView) {
    this.views.set(pane, { file, view });
    const next = this.pending.get(pane);
    if (next && next.file === file) this.arrive(pane, next);
    return () => {
      this.record(pane, file, view);
      this.views.delete(pane);
    };
  }
  private arrive(pane: string, next: Arrival) {
    requestAnimationFrame(() => {
      if (this.pending.get(pane) !== next) return;
      const info = this.views.get(pane);
      if (!info || info.file !== next.file) return;
      this.pending.delete(pane);
      const { view } = info;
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
      // A Tab can reach a link or widget before this frame. Respect that
      // focus instead of moving it back to the editor after the command.
      if (
        next.focus &&
        !this.w.state.layer &&
        this.w.state.layout.focused === pane &&
        !view.dom.contains(view.dom.ownerDocument.activeElement)
      )
        view.focus();
    });
  }
  bring(layout: Layout, seek?: Seek, focus = !this.w.state.mobile) {
    const file = active(layout).current;
    if (this.w.vault.entries.get(file)?.kind !== "note") return;
    const next = { file, seek, focus };
    this.pending.set(layout.focused, next);
    this.arrive(layout.focused, next);
  }
  protected visit(layout: Layout, seek?: Seek, keyboard = !this.w.state.mobile) {
    const file = active(layout).current;
    const recents = file
      ? [file, ...this.w.state.recents.filter((x) => x !== file).slice(0, 49)]
      : this.w.state.recents;
    this.w.update({ layout, recents, layer: undefined, drawer: undefined, leader: false });
    this.bring(layout, seek, keyboard);
  }
  open = (
    file: string,
    opts: { pane?: string; side?: Side; seek?: Seek; keyboard?: boolean } = {},
  ) => {
    const { vault, state } = this.w,
      entry = vault.entries.get(file);
    if (!entry || entry.deleted) {
      this.w.notify("File is in Trash.");
      return;
    }
    const target = opts.pane ?? state.layout.focused;
    if (opts.side) {
      const next = split(state.layout, opts.side, file, target);
      if (next === state.layout)
        return this.w.notify("Up to " + MAX_PANES + " panes fit in one window.");
      const info = this.views.get(target);
      if (info && info.file === file) this.record(target, file, info.view);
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
    if (place) this.bring(layout);
  }
  closeTab = (file = this.w.active, id = this.w.pane.id) => {
    const { layout } = this.w.state;
    if (!file && panes(layout.root).length > 1) return this.closePane(id);
    const next = closeTab(layout, file, id);
    // A delayed :wq may finish after its tab moved or closed. A background
    // close must leave the current pane, editor and any open palette alone.
    if (next === layout) return;
    this.closed = [file, ...this.closed.slice(0, 24)];
    if (id === layout.focused && file === this.w.active) this.visit(next);
    else this.w.update({ layout: next });
  };
  closePane(id = this.w.pane.id) {
    this.visit(closePane(this.w.state.layout, id));
  }
  nextTab(delta: number) {
    const { tabs, current } = this.w.pane;
    if (tabs.length) this.open(tabs[(tabs.indexOf(current) + delta + tabs.length) % tabs.length]);
  }
  zoom() {
    this.visit(zoom(this.w.state.layout));
  }
  drop(src: string, dst: string, file: string, where?: Side, copy = false, before?: string) {
    const entry = this.w.vault.entries.get(file);
    if (!entry || entry.deleted) return;
    this.visit(drop(this.w.state.layout, src, dst, file, where, copy, before));
  }
  travel(dir: "back" | "forward") {
    const layout = travel(this.w.state.layout, dir, (id) => {
      const entry = this.w.vault.entries.get(id);
      return !!entry && !entry.deleted;
    });
    this.visit(layout);
  }
  reconcile() {
    this.w.update({
      layout: clean(
        this.w.state.layout,
        (id) => !!this.w.vault.entries.get(id) && !this.w.vault.entries.get(id)!.deleted,
      ),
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
      zen: false,
      drawer: mobile ? "left" : undefined,
    });
  }
  async follow(source: Entry, target: string, syntax: "wiki" | "markdown", beside: boolean) {
    if (external.test(target)) {
      if (!/^https?:\/\//i.test(target) || !URL.canParse(target)) {
        this.w.notify("Only local files and web links can be opened.");
        return;
      }
      const url = new URL(target);
      if (url.username || url.password || url.href.length > 8192) {
        this.w.notify("This link can’t be opened.");
        return;
      }
      if (window.damaiNative?.openWeb) {
        if (!(await window.damaiNative.openWeb(url.href)))
          this.w.notify("Unable to open this link.");
      } else window.open(url.href, "_blank", "noopener,noreferrer");
      return;
    }
    const { destination: name, fragment } = destination(target);
    const found = name
      ? await this.w.index.resolve(source.id, target, syntax)
      : { targetId: source.id, reason: null };
    if (!found.targetId) {
      if (found.reason === "outside-vault") this.w.notify("This link points outside the vault.");
      else if (found.reason === "ambiguous") this.pick("open", name);
      else if (syntax === "wiki") this.w.layer({ type: "prompt", kind: "new", value: name });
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
                const blob = await fileBlob(this.w.vault, file);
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
