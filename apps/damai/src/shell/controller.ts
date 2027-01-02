import { desktop, changeFolder } from "../desktop";
import { EditorView } from "@codemirror/view";
import { toggleTask } from "../editor/blocks";
import { pluginEnabled } from "../pluginPreferences";
import { formatEditor } from "../editor/format";
import { composingKey } from "../design/platform";
import { getCM } from "@workbench/markdown-editor";
import { opensNativeJournal, openNativeJournal } from "../journal/native";
import type { AgentCommand } from "../vault/types";
import { Files } from "./files";
import { adjacent, balance, type Side } from "./layout";
import { binding, chordOf, commands, matchChord, registry, type CommandDef } from "./commands";

// System Back and native commands bypass the browser's modal focus trap.
// Leave a non-dismissible sheet in charge until the provider reports success
// or the user has a chance to see a failed write and its cleanup status.
const journalLocked = () => !!document.querySelector("[data-journal-locked]");

const arrow: Record<string, Side> = { h: "left", j: "down", k: "up", l: "right" };
const leaders: Record<string, string> = {
  "|": "pane.right",
  "-": "pane.down",
  w: "editor.save",
  e: "view.sidebar",
  f: "view.quickOpen",
  s: "view.search",
  b: "view.tabs",
  n: "note.new",
  k: "view.commands",
  z: "view.focus",
  v: "editor.vim",
  x: "pane.close",
};
export class Controller extends Files {
  openGuide(root: string) {
    const { w } = this;
    if (w.state.mobile || !pluginEnabled("guides") || (w.state.journal && journalLocked())) return;
    if (w.state.journal) this.run("journal.notes");
    if (w.state.journal) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.stopLeader();
    w.update({
      guide: { root },
      layer: undefined,
      drawer: undefined,
      zen: false,
      vaultSearch: undefined,
    });
  }
  leaveGuide() {
    const guide = this.w.state.guide;
    if (!guide) return;
    this.w.update({
      guide: guide.article ? { ...guide, article: false, fragment: undefined } : undefined,
    });
    if (!guide.article) this.resumeVim();
  }
  private leader = false;
  private hintTimer?: number;
  private cancelTimer?: number;

  private overlayFocus?: HTMLElement;
  private drawerFocus?: HTMLElement;
  restoreDrawerFocus() {
    const target = this.drawerFocus;
    this.drawerFocus = undefined;
    if (!target) return;
    const restore = () => {
      const { drawer, layer, journal, mobile, layout } = this.w.state;
      if (drawer || layer || journal || mobile || !target.isConnected) return;
      const active = document.activeElement;
      if (active !== document.body && !active?.closest("[inert]")) return;
      const pane = target.closest<HTMLElement>("[data-pane]")?.dataset.pane;
      if (pane && pane !== layout.focused && !target.closest("[data-workspace-toggle]")) return;
      const view = this.view;
      if (view?.contentDOM === target) view.focus();
      else target.focus({ preventScroll: true });
      return document.activeElement !== target;
    };
    // WebKit can leave the former surface inert until the next frame.
    if (restore()) {
      const frame = requestAnimationFrame(restore);
      return () => cancelAnimationFrame(frame);
    }
  }
  get settings() {
    return this.w.state.settings;
  }
  key = (id: string) => binding(this.settings, id);
  show = (id: string, entry = this.w.current): CommandDef => {
    const command = registry.get(id)!;
    if (id === "note.pin")
      return {
        ...command,
        name: entry && this.w.state.sidebar.pins.includes(entry.id) ? "Unpin" : "Pin",
      };
    if (id === "view.tabBar")
      return { ...command, name: this.w.state.sidebar.tabBar ? "Hide tab bar" : "Show tab bar" };
    if (id === "editor.live")
      return {
        ...command,
        name: this.settings.live ? "Show Markdown source" : "Show live preview",
      };
    if (id === "pane.zoom")
      return { ...command, name: this.w.state.layout.zoomed ? "Restore panes" : "Maximize pane" };
    if (id === "editor.vim")
      return { ...command, name: this.settings.vim ? "Turn Vim off" : "Turn Vim on" };
    if (id === "view.focus")
      return { ...command, name: this.w.state.zen ? "Leave focus mode" : "Enter focus mode" };
    return command;
  };
  private commandEntry(cmd: CommandDef, treeFile: string | undefined, file?: string) {
    const id = file ?? (cmd.needs && cmd.id.startsWith("note.") ? treeFile : undefined);
    return id === undefined ? this.w.current : this.w.entry(id);
  }
  available(id: string) {
    if (
      desktop &&
      (["vault.new", "view.journal", "view.sync"].includes(id) || id.startsWith("journal."))
    )
      return false;
    return !!this.w.vault.replica || !["note.history", "note.recover"].includes(id);
  }
  list(target?: string) {
    return commands.flatMap((cmd) => {
      if (!this.available(cmd.id)) return [];
      const entry = this.commandEntry(cmd, target);
      if (cmd.needs && (!entry || entry.deleted || (cmd.needs === "note" && entry.kind !== "note")))
        return [];
      if (
        (this.w.state.journal || this.w.state.guide) &&
        (cmd.needs ||
          cmd.id.startsWith("editor.") ||
          cmd.id.startsWith("pane.") ||
          cmd.id.startsWith("tab.") ||
          cmd.id.startsWith("focus.") ||
          cmd.id.startsWith("history."))
      )
        return [];
      if (cmd.id === "pane.remove" && this.w.state.layout.root.type === "pane") return [];
      if (cmd.id === "note.attach" && (entry?.id !== this.w.active || this.settings.reading))
        return [];
      if (
        (cmd.id === "editor.task" || cmd.id.startsWith("editor.format")) &&
        (this.settings.reading || this.w.state.mobile)
      )
        return [];
      return [this.show(cmd.id, entry)];
    });
  }
  mount() {
    this.resumeVim();
    const release = this.w.documents.observeChanges((file, changes) => {
      this.undoMemory.map(file, changes);
      this.remapPositions(file, changes);
    });
    // On a phone the OS can reclaim a background app without pagehide.
    const rememberReading = () => {
      if (document.hidden) this.saveState();
    };
    document.addEventListener("visibilitychange", rememberReading);
    window.addEventListener("pagehide", this.saveState);
    document.addEventListener("keydown", this.keydown, true);
    window.addEventListener("damai:command", this.native);
    window.addEventListener("damai:back", this.back);
    window.addEventListener("blur", this.stopLeader);
    return () => {
      release();
      this.stopLeader();
      document.removeEventListener("keydown", this.keydown, true);
      window.removeEventListener("damai:command", this.native);
      window.removeEventListener("damai:back", this.back);
      window.removeEventListener("blur", this.stopLeader);
      document.removeEventListener("visibilitychange", rememberReading);
      window.removeEventListener("pagehide", this.saveState);
    };
  }
  private native = (e: Event) => {
    const { id, target } = (e as CustomEvent<AgentCommand & { target?: string }>).detail ?? {};
    // A native menu may finish dismissing after the active note changed.
    if (
      target !== undefined &&
      (target !== (this.w.current?.id ?? "") || this.w.state.layer || this.w.state.drawer)
    )
      return;
    if (id && (registry.has(id) || id === "journal.notes" || id === "journal.open"))
      this.run(id, target || undefined);
  };
  private back = (e: Event) => {
    const { state } = this.w;
    if (state.layer) this.dismiss();
    else if (state.guide) this.leaveGuide();
    else if (state.journal) {
      if (journalLocked()) {
        e.preventDefault();
        return;
      }
      const handled = !window.dispatchEvent(new Event("damai:journal-back", { cancelable: true }));
      if (!handled) this.run("journal.notes");
    } else if (state.naming) this.finishNaming();
    else if (state.drawer) this.w.update({ drawer: undefined });
    else if (state.vaultSearch) this.closeVaultSearch();
    else if (state.zen) this.w.update({ zen: false });
    else if (state.layout.zoomed) this.zoom();
    else if (
      this.w.pane.back.length ||
      this.w.provisional.has(this.w.active) ||
      (state.mobile && this.mobileSearch?.file === this.w.active)
    )
      this.travel("back");
    else return;
    e.preventDefault();
  };
  closeVaultSearch = () => {
    this.w.update({ vaultSearch: undefined });
    this.bring(this.w.state.layout);
  };
  dismiss = () => {
    const { layer, mobile } = this.w.state;
    if (layer?.type === "prompt") return this.w.layer({ type: "preferences", page: "vault" });
    const preferences = layer?.type === "preferences";
    if (mobile && preferences && layer.page !== "settings")
      return this.w.layer({ type: "preferences", page: "settings" });
    this.w.layer();
    const target = this.overlayFocus;
    const search = this.w.state.vaultSearch;
    this.overlayFocus = undefined;
    if (preferences && (!target?.isConnected || target === document.body)) {
      this.resumeVim();
      return;
    }
    if (target?.isConnected && !this.w.state.mobile)
      requestAnimationFrame(() => {
        if (!this.w.state.layer && this.w.state.vaultSearch === search)
          target.focus({ preventScroll: true });
      });
  };
  finishNaming = () => {
    this.w.update({ naming: undefined });
    this.dismiss();
  };
  private stopLeader = () => {
    clearTimeout(this.hintTimer);
    clearTimeout(this.cancelTimer);
    this.leader = false;
    if (this.w.state.leader) this.w.update({ leader: false });
  };
  private keydown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composingKey(e)) return;
    const { state: s } = this.w;
    if (s.guide && !s.layer) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!e.repeat) this.leaveGuide();
      } else if (e.ctrlKey || e.metaKey) {
        const id = matchChord(s.settings, chordOf(e));
        if (
          id &&
          [
            "view.journal",
            "view.sidebar",
            "view.commands",
            "view.quickOpen",
            "view.settings",
            "view.search",
            "view.theme",
          ].includes(id)
        ) {
          e.preventDefault();
          if (!e.repeat) this.run(id);
        }
      }
      return;
    }
    if (s.journal && !s.layer) {
      if (e.ctrlKey || e.metaKey) {
        const id = matchChord(s.settings, chordOf(e));
        if (
          id &&
          (id === "view.journal" ||
            (["view.sidebar", "view.commands", "view.quickOpen", "editor.task"].includes(id) &&
              !s.mobile &&
              !document.querySelector("dialog[open]")))
        ) {
          e.preventDefault();
          if (!e.repeat) this.run(id);
        }
      }
      return;
    }
    if ((e.target as HTMLElement)?.closest?.("[data-capture]")) return;
    const key = e.key,
      control = e.ctrlKey || e.metaKey;
    const take = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (key === "Escape") {
      if (this.leader) {
        take();
        this.stopLeader();
        return;
      }
      if (s.layer) {
        take();
        this.dismiss();
        return;
      }
      if (s.drawer) {
        take();
        this.w.update({ drawer: undefined });
        return;
      }
      if (s.naming) {
        take();
        this.finishNaming();
        return;
      }
      if (s.vaultSearch && (e.target as HTMLElement)?.closest?.("[data-vault-search]")) {
        take();
        this.closeVaultSearch();
        return;
      }
      if (s.hint) {
        this.w.dismiss();
      }
    }
    const editor = (e.target as HTMLElement)?.closest?.(".cm-content");
    const view = editor && this.view;
    const vim = view && getCM(view)?.state.vim;
    const normal = vim && !vim.insertMode && !vim.visualMode;
    if (normal && !s.layer) {
      if (this.leader && !["Shift", "Control", "Alt", "Meta"].includes(key)) {
        this.stopLeader();
        // A modified chord has its own binding, even after the Space leader.
        if (!control && !e.altKey) {
          const id = leaders[key];
          take();
          if (id) this.run(id);
          return;
        }
      }
      if (key === " " && !control && !e.altKey && !e.shiftKey) {
        if (vim.expectLiteralNext || vim.inputState?.operator) return;
        take();
        if (e.repeat) return;
        this.leader = true;
        this.hintTimer = window.setTimeout(() => this.w.update({ leader: true }), 205);
        this.cancelTimer = window.setTimeout(this.stopLeader, 1900);
        return;
      }
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && arrow[key]) {
        take();
        this.run("focus." + arrow[key]);
        return;
      }
    }
    if (
      e.key === "Escape" &&
      s.zen &&
      !vim?.insertMode &&
      !vim?.visualMode &&
      !this.view?.dom.querySelector(".cm-panels,.cm-tooltip-autocomplete")
    ) {
      take();
      this.w.update({ zen: false });
      return;
    }
    if (key === "Tab" && e.ctrlKey && !s.layer) {
      take();
      this.nextTab(e.shiftKey ? -1 : 1);
      return;
    }
    if (!control && !e.altKey && !key.startsWith("F")) return;
    const id = matchChord(s.settings, chordOf(e));
    if (!id) return;
    if (
      s.layer &&
      ![
        "view.quickOpen",
        "view.commands",
        "view.search",
        "view.settings",
        "view.outline",
        "view.tabs",
      ].includes(id)
    )
      return;
    if (
      (id === "editor.task" || id.startsWith("editor.format")) &&
      (!editor || !this.view || this.view.state.readOnly || s.mobile)
    )
      return;
    if (id === "editor.find" && this.w.current?.kind !== "note") return;
    // Keep Option text available while writing in one pane and in ordinary
    // input fields. In a split, even the outer edge consumes a focus key.
    if (
      id.startsWith("focus.") &&
      e.altKey &&
      !control &&
      (this.boxes.length < 2 ||
        s.drawer ||
        (!editor &&
          (e.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable=true]")))
    )
      return;
    if (
      id === "pane.remove" &&
      e.altKey &&
      !control &&
      !editor &&
      (e.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable=true]")
    )
      return;
    take();
    if ((id === "view.settings" || id === "pane.remove") && e.repeat) return;
    // Menu shortcuts replayed by the native host have no IME flag.
    if (
      (id === "view.sidebar" || id === "view.inspector") &&
      (e.repeat || view?.compositionStarted)
    )
      return;
    if (!s.layer)
      this.overlayFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    this.run(id);
  };
  run = (id: string, file?: string) => {
    void this.perform(id, file).catch(this.w.error);
  };
  async perform(id: string, file?: string) {
    // A resize event can still be queued when a sidebar shortcut arrives.
    if (id === "view.sidebar" || id === "view.inspector" || id === "view.search") this.w.resize();
    const { w } = this,
      s = w.state,
      settings = s.settings;
    if (!this.available(id) || (s.journal && journalLocked())) return;
    if (
      s.guide &&
      !["view.sidebar", "view.commands", "view.quickOpen", "view.theme", "view.system"].includes(id)
    ) {
      if (registry.get(id)?.needs || /^(editor|pane|tab|focus|history)\./.test(id)) return;
      w.update({ guide: undefined });
    }
    if (
      ((id === "journal.open" || (id === "view.journal" && !s.journal)) &&
        !pluginEnabled("journal")) ||
      (id === "vault.export" && !pluginEnabled("zip")) ||
      (id.startsWith("editor.format") && !pluginEnabled("formatter"))
    ) {
      w.layer({ type: "preferences", page: "plugins" });
      return;
    }
    // A parked draft with a failed save must remain reachable even if
    // Journal has since been turned off. Only the mounted writer requests this.
    if (id === "journal.recover") id = "journal.open";
    if (id === "view.journal" || id === "journal.notes" || id === "journal.open") {
      const next = id === "view.journal" ? !s.journal : id === "journal.open";
      if (next && opensNativeJournal()) {
        this.stopLeader();
        w.update({ layer: undefined, drawer: undefined, hint: undefined });
        await openNativeJournal();
        return;
      }
      if (!!s.journal === next) {
        if (next) window.dispatchEvent(new Event("damai:journal-latest"));
        return;
      }
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.stopLeader();
      w.update({
        journal: next,
        vaultSearch: undefined,
        journalOverlay: false,
        layer: undefined,
        drawer: undefined,
        zen: false,
        hint: undefined,
      });
      if (!next) this.resumeVim();
      return;
    }
    if (s.journal && !s.mobile && id === "editor.task") {
      const target = document.activeElement?.closest<HTMLElement>(".cm-content");
      const view = target && EditorView.findFromDOM(target);
      if (view) toggleTask(view);
      return;
    }
    if (s.journal && !s.mobile && (id === "view.commands" || id === "view.quickOpen")) {
      if (!s.layer && document.querySelector("dialog[open]")) return;
      return this.pick(id === "view.commands" ? "commands" : "open");
    }
    if (s.journal && (s.mobile || id !== "view.sidebar")) {
      if (["view.search", "view.quickOpen", "editor.find"].includes(id))
        window.dispatchEvent(new Event("damai:journal-search"));
      if (id === "note.new") window.dispatchEvent(new Event("damai:journal-document"));
      return;
    }
    const cmd = registry.get(id);
    if (!cmd) return;
    if (id === "view.settings" && s.layer?.type === "preferences") return this.dismiss();
    const treeFile = this.treeFile;
    const entry = this.commandEntry(cmd, treeFile, file);
    if (s.layer) w.layer();
    if (cmd.needs && (!entry || entry.deleted || (cmd.needs === "note" && entry.kind !== "note")))
      return;
    if (
      s.drawer &&
      (!s.mobile || id !== "view.sidebar") &&
      id !== "view.inspector" &&
      id !== "view.collapse"
    )
      w.update({ drawer: undefined });
    if (id.startsWith("focus.")) {
      const next = adjacent(this.boxes, s.layout.focused, id.slice(6) as Side);
      if (next) this.focus(next, true);
      return;
    }
    const toSettings = (page: "settings" | "sync" | "writing" | "shortcuts" | "vault") =>
      w.layer({ type: "preferences", page });
    switch (id) {
      case "note.new":
        return this.ask(
          "new",
          undefined,
          document.activeElement?.closest<HTMLElement>("[data-tree-folder]")?.dataset.treeFolder,
        );
      case "note.rename":
      case "note.move":
        return this.ask(id === "note.move" ? "move" : "rename", entry);
      case "note.pin":
        return this.pin(entry!.id);
      case "note.duplicate":
        await this.duplicate(entry!);
        return;
      case "note.trash":
        return this.trash(entry!);
      case "note.path":
      case "note.link":
        return this.copy(entry!, id === "note.link");
      case "note.export":
        return this.download(entry!);
      case "note.reveal":
        this.reveal(entry!.path);
        return;
      case "note.history":
      case "note.recover": {
        const current = w.active;
        await w.documents.flush();
        if (w.state.layer || current !== w.active) return;
        const source = w.vault.entries.get(entry!.id);
        if (!source || source.deleted || source.kind !== "note") return;
        w.layer({ type: "timeline", id: source.id, recover: id === "note.recover" });
        return;
      }
      case "note.attach":
        if (entry?.id !== w.active || settings.reading)
          return w.notify("Open the note for editing to add attachments.");
        return this.choose(false, true);
      case "view.today":
        return this.today();
      case "view.quickOpen":
        return this.pick("open", undefined, treeFile);
      case "view.more":
        return w.layer({
          type: "actions",
          kind: "more",
          id: entry?.id,
          at: { x: window.innerWidth - 238, y: 44 },
        });
      case "view.commands":
        return this.pick("commands", undefined, treeFile);
      case "view.search":
        if (s.mobile) return this.pick("search", undefined, treeFile);
        this.keepFocus();
        this.overlayFocus = undefined;
        // Reveal the search temporarily, without changing saved rail visibility.
        return w.update({ vaultSearch: (s.vaultSearch ?? 0) + 1, drawer: undefined });
      case "view.pins":
        return this.pick("pins");
      case "view.tabBar":
        return w.sidebar({ tabBar: !s.sidebar.tabBar });
      case "view.collapse":
        return w.sidebar({ expanded: [] });
      case "view.tabs":
        return this.pick("tabs");
      case "view.outline":
        return this.pick("headings");
      case "view.settings":
        return toSettings(s.mobile ? "settings" : "writing");
      case "view.sync":
        return toSettings("sync");
      case "view.shortcuts":
        return toSettings("shortcuts");
      case "view.sidebar":
        if (s.mobile) w.update({ drawer: s.drawer === "left" ? undefined : "left" });
        else if (s.vaultSearch) {
          if (s.sidebar.open && !s.zen) w.sidebar({ open: false });
          this.closeVaultSearch();
        } else {
          w.update({ zen: false });
          w.sidebar({ open: !s.sidebar.open || s.zen });
        }
        return;
      case "view.inspector":
        if (s.mobile || s.width < 960) {
          if (!s.mobile && !s.drawer) {
            // Capture before React makes the editor and rails inert.
            const target = s.layer ? this.overlayFocus : document.activeElement;
            this.drawerFocus =
              target instanceof HTMLElement && target !== document.body ? target : undefined;
          }
          w.update({ drawer: s.drawer === "right" ? undefined : "right" });
        } else {
          w.update({ zen: false });
          w.sidebar({ right: !s.sidebar.right || s.zen });
        }
        return;
      case "view.focus":
        w.update({ zen: !s.zen, drawer: undefined, vaultSearch: undefined });
        this.bring(s.layout);
        return;
      case "view.theme":
        w.settings({ theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" });
        return;
      case "view.system":
        w.settings({ theme: "system" });
        return;
      case "history.back":
        return this.travel("back");
      case "history.forward":
        return this.travel("forward");
      case "pane.right":
      case "pane.down":
        return this.split(id === "pane.right" ? "right" : "down", entry?.id);
      case "pane.zoom":
        return this.zoom();
      case "pane.close":
        return this.closeTab();
      case "pane.remove":
        if (s.layout.root.type === "split") return this.closePane();
        if (desktop) return this.closeTab();
        return;
      case "pane.balance":
        w.update({ layout: balance(s.layout) });
        return;
      case "tab.duplicate":
        return this.duplicateTab();
      case "tab.next":
      case "tab.prev":
        this.nextTab(id === "tab.next" ? 1 : -1);
        return;
      case "tab.reopen":
        return this.reopen();
      case "vault.import":
        return this.choose(true);
      case "vault.export":
        return this.exportAll();
      case "vault.trash":
        return this.pick("trash");
      case "vault.new":
        return this.ask("vault");
      case "vault.switch":
        if (desktop) return changeFolder(w);
        return toSettings("vault");
      case "file.open":
        return this.choose();
      case "editor.task":
      case "editor.formatCode":
      case "editor.formatNote": {
        const view = this.view;
        if (!view || s.mobile || settings.reading || entry?.id !== w.active) return;
        if (!view.hasFocus) this.bring(s.layout);
        if (id === "editor.task") return toggleTask(view);
        return formatEditor(view, id === "editor.formatCode");
      }
      case "editor.save":
        await w.documents.flush();
        void w.sync.now();
        return;
      case "editor.native": {
        const { id: pane, current: tab } = w.pane;
        const { writeOnPhone } = await import("./writing");
        if (entry?.id === w.current?.id && pane === w.pane.id && tab === w.pane.current)
          return writeOnPhone(this);
        return;
      }
      case "editor.live":
        w.settings({ live: !settings.live, reading: false });
        break;
      case "editor.vim":
        w.settings({ vim: !settings.vim });
        break;
      case "editor.lines":
        w.settings({ lineNumbers: !settings.lineNumbers });
        break;
      case "editor.spell":
        w.settings({ spellcheck: !settings.spellcheck });
        break;
      case "editor.read":
        w.settings({ reading: !settings.reading });
        break;
      case "editor.wrap":
        w.settings({ wrap: !settings.wrap });
        break;
      case "editor.find":
        window.dispatchEvent(new CustomEvent("damai:find", { detail: s.layout.focused }));
        return;
    }
    this.bring(s.layout);
  }
}
