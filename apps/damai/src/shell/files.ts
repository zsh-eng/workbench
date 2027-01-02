import { pluginEnabled } from "../pluginPreferences";
import {
  directory,
  isNotePath,
  newNote,
  notePath,
  trashEntry,
  renameEntry,
} from "../vault/records";
import {
  batches,
  downloadFile,
  importInto,
  saveAs,
  zipVault,
  type Outcome,
} from "../vault/transfer";
import { move } from "../vault/rename";
import { escapeWiki } from "../search/links";
import type { Entry } from "../vault/types";
import { Navigation } from "./navigation";
import { loadManaged, rememberProfile, type Report, type Layer } from "./workspace";

type SelectionTarget = {
  pane: string;
  tab: string;
  id: string;
  at: number;
  text: import("@codemirror/state").Text;
};
type ImportTarget = { parent?: string; insertion?: SelectionTarget };

export class Files extends Navigation {
  private transfer?: AbortController;
  private picker?: ImportTarget;
  ask(kind: "new" | "rename" | "move" | "vault" | "label", entry = this.w.current, folder = "") {
    if (kind === "new") return this.beginNote(folder);
    if (kind === "rename" || kind === "move") {
      if (entry)
        this.w.update({
          naming: { entry, kind, pane: this.w.pane.id },
          layer: undefined,
          drawer: undefined,
          zen: false,
        });
      return;
    }
    this.w.layer({ type: "prompt", kind, value: kind === "label" ? this.w.profile.name : "" });
  }
  async submit(prompt: Extract<Layer, { type: "prompt" }>, value: string) {
    if (!value.trim()) throw Error("Enter a name.");
    if (prompt.kind === "vault")
      return this.w.switch({ id: crypto.randomUUID(), name: value.trim() });
    const profile = { ...this.w.profile, name: value.trim() };
    rememberProfile(profile);
    this.w.profile = profile;
    this.w.layer({ type: "preferences", page: "vault" });
  }
  async related(entry: Entry, moving: boolean) {
    if (!this.w.vault.replica) return [];
    const targets = await this.w.index.backlinks(entry.id);
    if (moving && entry.kind === "note") {
      for (const link of await this.w.index.outgoing(entry.id))
        if (link.targetId && link.destination) targets.push(link);
    }
    return targets;
  }
  async nameFile(original: Entry, path: string, links = true) {
    const { vault } = this.w;
    await this.w.documents.flush();
    const entry = this.w.entry(original.id);
    if (!entry || entry.deleted) throw Error("This file is no longer available.");
    if (entry.path !== original.path) throw Error("The file moved. Check its new location first.");
    if (vault.conflicts(path, entry)) throw Error("A file or folder already uses this name.");
    if (this.w.provisional.has(entry.id)) {
      await vault.commit([renameEntry(entry, path, vault.actor)]);
      return;
    }
    if (entry.path === path) return;
    const targets = links
      ? await this.related(entry, directory(path) !== directory(entry.path))
      : [];
    const result = await move(vault, entry, path, targets);
    if (result.count || result.skipped)
      this.w.notify(
        result.count +
          " links updated" +
          (result.skipped ? " · " + result.skipped + " left unchanged" : ""),
      );
  }
  async create(value: string, content = "") {
    const path = notePath(value),
      vault = this.w.vault;
    if (vault.conflicts(path)) throw Error("A file or folder already uses this path.");
    const entry = newNote(path, content, vault.actor);
    await vault.commit([entry]);
    this.open(entry.id, { keyboard: true });
    if (!this.w.state.mobile) this.reveal(entry.path);
    return entry;
  }
  async today() {
    const now = new Date(),
      name = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0"),
      ].join("-");
    const path = "Journal/" + name + ".md";
    const prior = this.w.vault.byPath(path);
    if (prior) this.open(prior.id);
    else await this.create(path);
  }
  async duplicate(entry: Entry) {
    await this.w.documents.flush();
    const original = this.w.vault.entries.get(entry.id);
    if (!original || original.deleted) throw Error("This note was removed.");
    const stem = original.path.replace(/\.(md|markdown|txt)$/i, "") + " copy";
    let path = stem + ".md",
      i = 2;
    while (this.w.vault.byPath(path)) path = stem + " " + i++ + ".md";
    return this.create(path, original.text);
  }
  pin(id: string) {
    const { pins } = this.w.state.sidebar;
    this.w.sidebar({
      pins: pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id],
    });
  }
  async trash(entry: Entry, deleted = true) {
    const { vault } = this.w;
    await this.w.documents.flush();
    const latest = vault.entries.get(entry.id);
    if (!latest || latest.deleted === deleted) return;
    if (!deleted && vault.conflicts(latest.path))
      throw Error("Resolve the file or folder conflict before restoring.");
    const [saved] = await vault.commit([trashEntry(latest, deleted, vault.actor)]);
    if (!deleted) {
      this.w.dismiss();
      this.open(saved.id);
      return;
    }
    this.reconcile();
    this.w.notify(
      "Moved to Trash",
      false,
      "Undo",
      () => void this.trash(saved, false).catch(this.w.error),
    );
  }
  async download(entry: Entry) {
    await this.w.documents.flush();
    const latest = this.w.vault.entries.get(entry.id) ?? entry;
    await downloadFile(this.w.vault, latest);
  }
  cancel = () => this.transfer?.abort();
  private start(kind: "import" | "export") {
    if (this.transfer) throw Error("Finish the current file transfer first.");
    this.transfer = new AbortController();
    this.w.update({ transfer: { kind, done: 0 }, layer: undefined });
    return this.transfer.signal;
  }
  private finish() {
    this.transfer = undefined;
    this.w.update({ transfer: undefined });
  }
  async backupVault() {
    const vault = this.w.vault.replica;
    if (!vault) return;
    const signal = this.start("export");
    try {
      await this.w.documents.flush();
      const { archive } = await import("../vault/archive");
      const data = await archive(vault, this.w.state.settings, signal);
      const name = this.w.profile.name.replace(/[^a-zA-Z0-9_-]/g, "_");
      if (
        await saveAs(
          data,
          name + "-" + new Date().toISOString().replace(/:/g, "-") + ".damai",
          signal,
        )
      )
        this.w.notify("Unencrypted backup prepared. Keep this file private.");
    } finally {
      this.finish();
    }
  }
  async restoreBackup(file: File) {
    const signal = this.start("import");
    const profile = {
      id: crypto.randomUUID(),
      name: file.name.replace(/\.damai$/i, "") + " (restored)",
    };
    try {
      const { readArchive } = await import("../vault/archive");
      const { Vault } = await loadManaged();
      const { settings, entries, files, checkpoints } = await readArchive(file, signal);
      signal.throwIfAborted();
      const vault = await Vault.open(profile.id);
      try {
        // Only a new isolated database can accept an archive. Existing
        // accounts, pending uploads, membership and cursors stay separate.
        await vault.commit(entries, { files, checkpoints, origin: "pull" });
      } finally {
        vault.close();
      }
      rememberProfile(profile);
      localStorage.setItem("damai.ui." + profile.id, JSON.stringify({ settings, typography: 1 }));
    } finally {
      this.finish();
    }
    await this.w.switch(profile);
  }
  private async report(report: Report) {
    this.w.layer({ type: "report", report });
    await this.w.vault.replica?.setMeta("report." + report.kind, report).catch(this.w.error);
  }
  async exportAll(reviewed?: Report) {
    // A saved report can outlive the plugin setting that created it.
    if (!pluginEnabled("zip")) {
      this.w.layer({ type: "preferences", page: "plugins" });
      return;
    }
    const signal = this.start("export");
    try {
      await this.w.documents.flush();
      await this.w.vault.refresh();
      let warning = "";
      const data = await zipVault(
        this.w.vault,
        (done, total) => this.w.update({ transfer: { kind: "export", done, total } }),
        signal,
        (message) => {
          if (reviewed?.kind === "export" && reviewed.warning === message) return;
          warning = message;
          throw new DOMException("Review before exporting", "AbortError");
        },
      ).catch(async (error) => {
        if (!warning) throw error;
        await this.report({ kind: "export", at: Date.now(), warning });
      });
      if (!data) return;
      const name = this.w.profile.name.replace(/^[.\s]+/, "").replace(/[\\/:]/g, "-") || "Damai";
      if (await saveAs(data, name + ".zip", signal)) this.w.notify("Vault exported");
      if (reviewed?.kind === "export" && !this.w.state.layer)
        this.w.layer({ type: "report", report: reviewed });
    } finally {
      this.finish();
    }
  }
  private anchored(pane: string, id: string, at?: number): SelectionTarget {
    const current = this.views.get(pane);
    if (current?.file !== id || current.view.state.readOnly)
      throw Error("This note isn’t available for editing.");
    const { doc, selection } = current.view.state;
    return { pane, id, tab: current.tab, text: doc, at: at ?? selection.main.head };
  }
  choose(folder = false, attach = false, destination = "") {
    const native = window.damaiNative;
    this.w.layer();
    const target: ImportTarget = {
      parent: destination,
      insertion:
        attach && this.w.current?.kind === "note"
          ? this.anchored(this.w.pane.id, this.w.active)
          : undefined,
    };
    if (native) {
      const source = folder ? native.pickFolderBatches : native.pickFileBatches;
      if (source) void this.receive(source, target).catch(this.w.error);
      else {
        const selection = folder ? native.pickFolder?.() : native.pickFiles?.();
        if (selection)
          void selection.then((files) => this.receive(files, target)).catch(this.w.error);
      }
      return;
    }
    // A cancelled chooser must never retarget a later drag or paste.
    this.picker = target;
    const field = document.getElementById(folder ? "pick-folder" : "pick-files");
    field?.addEventListener("cancel", this.cancelPicker, { once: true });
    field?.click();
  }
  cancelPicker = () => {
    this.picker = undefined;
  };
  receivePicker(files: File[]) {
    const target = this.picker;
    this.cancelPicker();
    return this.receive(files, target);
  }
  async attach(pane: string, id: string, files: File[], at?: number) {
    if (files.length) await this.receive(files, { insertion: this.anchored(pane, id, at) });
  }
  async receive(
    files: FileList | File[] | ((signal: AbortSignal) => AsyncIterable<File[]>),
    { insertion, parent = "" }: ImportTarget = {},
  ) {
    const selection = typeof files === "function" ? files : Array.from(files);
    const signal = this.start("import");
    let imported = 0;
    try {
      const source = typeof selection === "function" ? selection(signal) : batches(selection);
      const home = insertion ? "Attachments" : parent;
      const paths: string[] = [];
      const collect = async function* () {
        for await (const packet of source) {
          if (insertion) for (const file of packet) paths.push(home + "/" + file.name);
          yield packet;
        }
      };
      const status = (r: Outcome) => {
        imported = r.imported;
        this.w.update({
          transfer: {
            kind: "import",
            done: r.imported + r.same + r.failed + r.skipped + r.conflicts,
            total: typeof selection === "function" ? undefined : selection.length,
          },
        });
      };
      const result = await importInto(this.w.vault, collect(), {
        parent: home,
        onProgress: status,
        signal,
      });
      if (result.conflicts || result.failed || result.skipped)
        await this.report({ kind: "import", at: Date.now(), result, parent: home });
      else if (insertion) {
        const sourceNote = this.w.entry(insertion.id);
        if (sourceNote?.kind !== "note" || sourceNote.deleted || this.w.state.settings.reading) {
          this.w.notify("Files saved in Attachments. The note is no longer editable.");
        } else {
          const buffer = this.w.documents.get(sourceNote);
          const origin = this.views.get(insertion.pane);
          const view =
            origin?.file === sourceNote.id && origin.tab === insertion.tab
              ? origin.view
              : undefined;
          // File reads can finish after typing, an incoming edit or a tab
          // switch. Never apply a stale offset to changed text.
          if (!view || view.state.readOnly) {
            this.w.notify("Files saved in Attachments. The original tab is no longer active.");
            return;
          }
          if (!buffer.doc.eq(insertion.text) || view.composing) {
            this.w.notify("Files saved in Attachments. The note changed before insertion.");
            return;
          }
          const position = insertion.at;
          const toInsert = paths
            .filter((path) => this.w.vault.byPath(path))
            .map((path) => (isNotePath(path) ? "" : "!") + "[[" + escapeWiki(path) + "]]")
            .join("\n");
          view.dispatch({
            changes: { from: position, insert: toInsert },
            selection: { anchor: position + toInsert.length },
            scrollIntoView: true,
          });
        }
      } else if (!insertion && result.first) {
        this.open(result.first, { keyboard: false });
      }
      if (result.conflicts || result.failed || result.skipped) return;
      if (result.imported)
        this.w.notify(
          result.imported === 1
            ? "File imported"
            : result.imported.toLocaleString() + " files imported",
        );
      else if (!result.imported && result.same) this.w.notify("Already in this vault");
      if (result.imported > 0 && navigator.storage?.persist)
        void navigator.storage.persist().catch(() => {});
    } catch (error) {
      if (signal.aborted && imported)
        this.w.notify(
          "Import stopped. Kept " +
            imported.toLocaleString() +
            (imported === 1 ? " file." : " files."),
        );
      throw error;
    } finally {
      this.finish();
    }
  }
  async copy(entry: Entry, link: boolean) {
    await navigator.clipboard.writeText(
      link ? "[[" + escapeWiki(this.wikiPath(entry.path)) + "]]" : entry.path,
    );
    this.w.notify(link ? "Wiki link copied" : "Path copied");
  }
  async restoreVersion(entry: Entry, text: string) {
    const layer = this.w.state.layer;
    const restored = await this.w.documents.restoreVersion(entry, text);
    if (this.w.state.layer === layer) this.w.layer();
    this.w.notify("Earlier version restored", false, "Undo", () => {
      void this.w.documents.restoreVersion(restored, entry.text).then(this.w.dismiss, this.w.error);
    });
  }
}
