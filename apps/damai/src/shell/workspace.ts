import { desktop } from "../desktop";
import { readView, saveView } from "./viewStorage";
import { tree } from "./tree";
import { Sync } from "../vault/sync";
import { plugin, unavailable } from "../plugins";
import { prepareLoro } from "../vault/records";
import type { NotesBackend } from "../vault/backend";
import { defaults, restoreSettings, validateSettings, type Settings } from "../vault/settings";
import { untouchedPreview } from "../vault/legacy";
import type { Entry } from "../vault/types";
import type { Outcome } from "../vault/transfer";
import { SearchClient } from "../search/client";
import type { SearchHit } from "../search/types";
import { AgentDisplays } from "../editor/agents";
import { Documents } from "../editor/documents";
import {
  active,
  clean,
  fileIn,
  fresh,
  openTab,
  panes,
  split,
  loadLayout,
  sharedLayout,
  type Layout,
} from "./layout";

const loadFolder = plugin("folder", () => import("../vault/folder"));
export const loadManaged = plugin(
  "managed",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("../vault/store"),
);

type VaultResults = {
  query: string;
  revision: number;
  hits: SearchHit[];
  selected?: string;
  failed?: boolean;
};
export type Profile = { id: string; name: string };
export type Page = "settings" | "writing" | "shortcuts" | "sync" | "vault" | "plugins";
export type Mode =
  | "open"
  | "search"
  | "commands"
  | "headings"
  | "tabs"
  | "pins"
  | "trash"
  | "backlinks";
export type Photo = {
  type: "image";
  source: HTMLImageElement;
  origin: DOMRect;
  name: string;
  blob: Blob;
};
export type Layer =
  | Photo
  | { type: "palette"; mode: Mode; invocation: string; query?: string; treeFile?: string }
  | { type: "preferences"; page: Page }
  | {
      type: "prompt";
      kind: "vault" | "label";
      value: string;
      id?: string;
      parent?: string;
    }
  | {
      type: "actions";
      kind: "vault" | "file" | "more" | "folder" | "layout";
      id?: string;
      path?: string;
      at: { x: number; y: number; button?: HTMLElement };
    }
  | { type: "timeline"; id: string; recover?: boolean }
  | { type: "report"; report: Report };
export type Report = { at: number } & (
  | { kind: "import"; result: Outcome; parent: string }
  | { kind: "export"; warning: string }
);
export type Naming = { entry: Entry; kind: "rename" | "move"; pane: string };
type TitleDraft = { value: string; error?: string; saving?: boolean };
export type Sidebar = {
  width: number;
  open: boolean;
  expanded: string[];
  pins: string[];
  right: boolean;
  wide: number;
  tabBar: boolean;
};
export type SettingsValue = Required<Settings>;
export type State = {
  layout: Layout;
  sidebar: Sidebar;
  settings: SettingsValue;
  layer?: Layer;
  vaultSearch?: number;
  detail: "outline" | "links" | "properties";
  drawer?: "left" | "right";
  zen: boolean;
  journal?: boolean;
  guides: string[];
  guide?: { root: string; file?: string; article?: boolean; fragment?: string };
  journalOverlay?: boolean;
  mobile: boolean;
  width: number;
  recents: string[];
  revision: number;
  topology: number;
  naming?: Naming;
  transfer?: { kind: "import" | "export"; done: number; total?: number };
  catchup: boolean;
  hint?: { body: string; alert?: boolean; action?: string; onClick?: () => void };
  leader: boolean;
};
const fixtures = import.meta.env.MODE === "fixtures";
const personal = { id: "default", name: "My vault" };
const previous = { id: "sample", name: "Previous vault" };
const profileKey = "damai.v1.profiles";
export function profiles(): Profile[] {
  if (desktop) return [];
  try {
    const list = JSON.parse(localStorage.getItem(profileKey) ?? "null") as Profile[];
    if (
      Array.isArray(list) &&
      list.length &&
      list.every((p) => typeof p.name === "string" && typeof p.id === "string")
    )
      return list;
  } catch {
    /* retain stored database even if a workspace label was damaged */
  }
  if (fixtures) return [{ id: "sample", name: "Fieldwork" }];
  // Early builds stored only the current ID until a second vault was created.
  if (
    localStorage.getItem("damai.v1.current") === "sample" ||
    localStorage.getItem("damai.ui.sample")
  )
    return [previous];
  return [personal];
}
export function rememberProfile(next: Profile) {
  const people = profiles();
  const existing = people.findIndex((p) => p.id === next.id);
  if (existing < 0) people.push(next);
  else people[existing] = next;
  localStorage.setItem(profileKey, JSON.stringify(people));
}
export function chooseProfile() {
  // Bare URLs use the preferred vault only for a new navigation. Pin that
  // choice to this history entry so another window cannot redirect a reload.
  const remembered = history.state?.damaiVault;
  const requested =
    new URL(location.href).searchParams.get("vault") ||
    remembered ||
    localStorage.getItem("damai.v1.current");
  const list = profiles();
  const current = list.find((p) => p.id === requested) ?? list[0];
  if (remembered !== current.id) {
    localStorage.setItem("damai.v1.current", current.id);
    try {
      history.replaceState({ ...history.state, damaiVault: current.id }, "");
    } catch {
      // Some embedded browser hosts restrict session history changes.
    }
  }
  return current;
}
export const defaultRail = { width: 268, wide: 262 } as const;
const number = (n: unknown, lower: number, upper: number, or: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(upper, Math.max(lower, n)) : or;
const strings = (x: unknown, other: string[] = []) =>
  Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : other;
export const phone = () =>
  window.innerWidth <= 740 ||
  (window.innerWidth <= 1024 &&
    window.innerHeight <= 540 &&
    window.matchMedia("(pointer:coarse)").matches);
const useSample = (id: string) => fixtures && id === "sample";
export type Persistent = Pick<State, "layout" | "sidebar" | "detail" | "settings" | "recents">;
function savedView(key: string, store: "localStorage" | "sessionStorage") {
  const value = readView(store, key);
  const saved = (
    value && typeof value === "object" && !Array.isArray(value) ? value : {}
  ) as Partial<Persistent> & { typography?: number; tabLayout?: Layout };
  if (saved.settings !== undefined) {
    try {
      saved.settings = restoreSettings(saved.settings, saved.typography === undefined);
    } catch {
      delete saved.settings;
    }
  }
  return saved;
}
function initial(vault: NotesBackend, first?: string): State {
  const key = "damai.ui." + vault.key;
  const exists = (id: string) => {
    const e = vault.entries.get(id);
    return !!e && !e.deleted;
  };
  const live = vault.live().sort((a, b) => b.updatedAt - a.updatedAt);
  const prior = savedView(key, "localStorage");
  const own = savedView(key, "sessionStorage");
  const localLayout = loadLayout(own.layout, exists);
  if (localLayout) {
    prior.recents = own.recents;
    if (own.sidebar)
      prior.sidebar = { ...own.sidebar, pins: prior.sidebar?.pins ?? own.sidebar.pins };
    prior.detail = own.detail;
  }
  const layout =
    localLayout ??
    loadLayout(prior.tabLayout, exists) ??
    loadLayout(prior.layout, exists) ??
    fresh(first ?? live.find((r) => r.kind === "note")?.id ?? live[0]?.id);
  const config = prior.sidebar;
  const pins = useSample(vault.key) ? live.slice(0, 2).map((e) => e.id) : [];
  const sidebar: Sidebar = {
    width: number(config?.width, 190, 465, defaultRail.width),
    open: config?.open !== false,
    expanded: strings(config?.expanded, useSample(vault.key) ? ["Coast", "Ideas"] : []),
    pins: strings(config?.pins, pins).filter(exists),
    right: config?.right === true,
    wide: number(config?.wide, 200, 465, defaultRail.wide),
    tabBar: config?.tabBar === true,
  };
  const settings = prior.settings ?? defaults;
  const detail =
    prior.detail === "properties" || prior.detail === "links" ? prior.detail : "outline";
  return {
    layout,
    settings,
    sidebar,
    guides: [...new Set(strings(readView("localStorage", "damai.guides." + vault.key), []))].filter(
      Boolean,
    ),
    detail,
    recents: strings(prior.recents, pins).filter(exists),
    width: window.innerWidth,
    mobile: phone(),
    zen: false,
    leader: false,
    revision: 0,
    topology: 0,
    catchup: false,
  };
}

export class Workspace {
  readonly index = new SearchClient();
  readonly documents: Documents;
  readonly sync: Sync;
  readonly agents: AgentDisplays;
  // Journal stays mounted behind Notes. A vault switch unloads both.
  private prepareJournalForSwitch?: () => Promise<boolean>;
  // Window-local and off the React update path. A pending reveal must
  // survive a closed sidebar until its virtual tree is mounted.
  readonly treePosition = {
    row: 0,
    reveal: "",
    remember(row: number) {
      this.row = row;
    },
    takeReveal() {
      const path = this.reveal;
      this.reveal = "";
      return path;
    },
  };
  // Never persist a search or rerender the workspace for each keystroke.
  // Keep just the last page in this window so reopening the rail is immediate.
  searchDraft: { query: string; results?: VaultResults } = { query: "" };
  rememberSearch(query: string, results?: VaultResults) {
    const draft = { query, results };
    this.searchDraft = results?.failed ? { query } : draft;
    return draft;
  }
  private subscribers = new Set<() => void>();
  private version: State;
  private persistTimer?: number;
  private hintTimer?: number;
  private frame?: number;
  private changed = false;
  private treeCache?: { generation: number; value: ReturnType<typeof tree> };
  fileTree(generation: number) {
    if (this.treeCache?.generation !== generation)
      this.treeCache = { generation, value: tree(this.vault.entries.values(), this.vault.folders) };
    return this.treeCache.value;
  }
  private fileCache?: { revision: number; value: Entry[] };
  catalog(revision: number) {
    if (this.fileCache?.revision !== revision)
      this.fileCache = { revision, value: [...this.vault.entries.values()] };
    return this.fileCache.value;
  }
  // Untouched tabs have a real editor and ID, but never join the vault,
  // its search index, exports or sync queue until the user writes.
  readonly provisional = new Map<string, Entry>();
  // A body checkpoint promotes the note independently of a title in
  // progress. Keep its input mounted, including any validation failure.
  private titles = new Map<string, TitleDraft>();
  hasNewTitle(id: string) {
    return this.provisional.has(id) || this.titles.has(id);
  }
  titleDraft(id: string) {
    return this.titles.get(id);
  }
  editTitle(id: string, draft?: TitleDraft) {
    const before = this.titles.get(id);
    if (draft) this.titles.set(id, draft);
    else this.titles.delete(id);
    // Text itself lives in the input. Only refresh the chrome when
    // changing the status or closing a title after its first save.
    if (before?.error !== draft?.error || before?.saving !== draft?.saving || (before && !draft))
      this.update({});
  }
  entry(id: string) {
    return this.vault.entries.get(id) ?? this.provisional.get(id);
  }
  private topology = new Map<string, string>();
  private release: () => void;
  private constructor(
    readonly vault: NotesBackend,
    public profile: Profile,
    first?: string,
  ) {
    this.version = initial(vault, first);
    this.documents = new Documents(vault, this.error);
    this.sync = new Sync(vault.replica);
    this.agents = new AgentDisplays(this.sync.agents);
    for (const { id, path, deleted } of vault.entries.values())
      if (!deleted) this.topology.set(id, path);
    void this.index.replace(vault.live()).catch(this.error);
    this.release = vault.subscribe((items) => this.onItems(items));
    window.addEventListener("pagehide", this.persist);
    window.addEventListener("resize", this.resize);
    document.addEventListener("visibilitychange", this.visibility);
  }
  static async open(profile?: Profile) {
    if (desktop) throw Error("Use Open folder on desktop.");
    if (!profile && new URL(location.href).searchParams.get("folder") === "1") {
      const { FolderVault } = await loadFolder();
      const folder = await FolderVault.open();
      return Workspace.openBackend(folder, { id: folder.key, name: folder.label });
    }
    const automatic = !profile && !new URL(location.href).searchParams.has("vault");
    const [{ Vault }] = await Promise.all([loadManaged(), prepareLoro()]);
    if (
      !profile &&
      !fixtures &&
      !localStorage.getItem(profileKey) &&
      !localStorage.getItem("damai.v1.current")
    ) {
      const prior = await Vault.priorDefaults();
      if (
        prior.preview &&
        !localStorage.getItem(profileKey) &&
        !localStorage.getItem("damai.v1.current")
      ) {
        if (prior.personal) localStorage.setItem(profileKey, JSON.stringify([personal, previous]));
        else localStorage.setItem("damai.v1.current", previous.id);
      }
    }
    profile ??= chooseProfile();
    let vault = await Vault.open(profile.id);
    let first: string | undefined;
    if (
      !fixtures &&
      automatic &&
      profile.id === "sample" &&
      !localStorage.getItem(profileKey) &&
      (await untouchedPreview(vault)) &&
      !localStorage.getItem(profileKey)
    ) {
      rememberProfile(personal);
      localStorage.setItem("damai.v1.current", personal.id);
      try {
        history.replaceState({ ...history.state, damaiVault: personal.id }, "");
      } catch {
        // Embedded browser hosts can restrict session history changes.
      }
      vault.close();
      profile = personal;
      vault = await Vault.open(profile.id);
    }
    if (fixtures && profile.id === "sample") {
      const { seedSample, prepareSample } = await import("../vault/sample");
      if (!vault.entries.size) {
        const init = async () => {
          await vault.refresh();
          if (!vault.entries.size) first = (await seedSample(vault))[0].id;
        };
        if (navigator.locks) await navigator.locks.request("damai.sample", init);
        else await init();
      }
      await prepareSample(vault);
    }
    return Workspace.openBackend(vault, profile, first);
  }
  static async openBackend(vault: NotesBackend, profile: Profile, first?: string) {
    const workspace = new Workspace(vault, profile, first);
    // Saved positions belong to the departing editor's last text. Restore
    // the local journal before mounting views so a late replay cannot shift
    // the same selection twice. The hub and search index stay off this path.
    await workspace.recover();
    vault.watch?.(workspace.error, (file, source) =>
      workspace.notify(
        "The file changed on disk. Your edits are in " + file.path,
        true,
        "Compare",
        () => {
          const layout = workspace.state.layout;
          const current = vault.entries.get(source);
          const next =
            current && !current.deleted ? split(openTab(layout, source), "right", file.id) : layout;
          workspace.update({ layout: openTab(next, file.id) });
          workspace.dismiss();
        },
      ),
    );
    if (vault.skipped) workspace.notify(vault.skipped + " unsupported files skipped.", true);
    void workspace.sync.init().catch(workspace.error);
    return workspace;
  }
  private async recover() {
    try {
      const count = await this.documents.recover();
      if (count)
        this.notify(count === 1 ? "Recovered one draft." : "Recovered " + count + " drafts.");
    } catch (e) {
      this.error(e);
    }
  }
  async close() {
    this.persist();
    this.release();
    window.removeEventListener("pagehide", this.persist);
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("visibilitychange", this.visibility);
    this.agents.close();
    this.sync.destroy();
    await this.documents.close();
    this.index.dispose();
    this.vault.close();
  }
  private visibility = () => {
    if (document.hidden) this.persist();
    else void this.vault.refresh().catch(this.error);
  };
  resize = () => {
    const mobile = phone();
    if (this.version.width !== window.innerWidth || mobile !== this.version.mobile)
      this.update({
        mobile,
        guide: mobile ? undefined : this.state.guide,
        width: window.innerWidth,
        vaultSearch: mobile ? undefined : this.version.vaultSearch,
        drawer:
          this.version.mobile !== mobile || (!mobile && window.innerWidth >= 960)
            ? undefined
            : this.version.drawer,
      });
  };
  // The worker sees a commit before the next frame publishes its revision.
  get indexedRevision() {
    return this.frame === undefined ? this.version.revision : undefined;
  }
  private onItems(items: readonly Entry[]) {
    if (!items.length && this.vault.folders) this.changed = true;
    const deleted: string[] = [],
      changed: Entry[] = [];
    for (const item of items) {
      this.provisional.delete(item.id);
      const prev = this.topology.get(item.id);
      if (item.deleted) {
        this.titles.delete(item.id);
        if (prev !== undefined) this.changed = true;
        this.topology.delete(item.id);
        deleted.push(item.id);
      } else {
        if (prev !== item.path) this.changed = true;
        this.topology.set(item.id, item.path);
        changed.push(item);
      }
    }
    if (items.length) void this.index.update(changed, deleted).catch(this.error);
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      const { layout, revision, topology } = this.version;
      const exists = (id: string) => this.topology.has(id) || this.provisional.has(id);
      const next = this.changed ? clean(layout, exists) : layout;
      if (!active(next).current && !active(next).tabs.length && this.version.catchup) {
        const first = this.vault.live().find((e) => e.kind === "note");
        if (first) this.update({ layout: fresh(first.id), catchup: false });
      } else if (next !== layout) this.update({ layout: next });
      this.update({ revision: revision + 1, topology: topology + Number(this.changed) });
      this.changed = false;
    });
  }
  subscribe = (fn: () => void) => {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  };
  snapshot = () => this.version;
  get state() {
    return this.version;
  }
  get pane() {
    return active(this.version.layout);
  }
  get current() {
    return this.entry(this.active);
  }
  get active() {
    return fileIn(this.pane);
  }
  private changedSettings = false;
  private changedPins = false;
  update(patch: Partial<State>) {
    // Naming stays in its original split until that pane is closed.
    const owner = this.version.naming?.pane;
    if (owner && patch.layout && !panes(patch.layout.root).some((p) => p.id === owner))
      patch = { ...patch, naming: undefined };
    if (patch.settings && patch.settings !== this.version.settings) this.changedSettings = true;
    if (patch.sidebar && patch.sidebar.pins !== this.version.sidebar.pins) this.changedPins = true;
    this.version = { ...this.version, ...patch };
    for (const fn of this.subscribers) fn();
    if (patch.layout || patch.settings || patch.sidebar || patch.detail || patch.recents) {
      clearTimeout(this.persistTimer);
      this.persistTimer = window.setTimeout(this.persist, 180);
    }
  }
  persist = () => {
    clearTimeout(this.persistTimer);
    const { sidebar, settings, layout, recents, detail } = this.version;
    const key = "damai.ui." + this.vault.key;
    // Newly opened windows start with the last layout. Do not undo
    // another window's preferences just because this one moved a split.
    const snapshot = { sidebar, layout, recents, detail };
    const prior = savedView(key, "localStorage");
    const saved = this.changedSettings ? settings : (prior.settings ?? settings);
    const pins = this.changedPins ? sidebar.pins : (prior.sidebar?.pins ?? sidebar.pins);
    const shared = JSON.stringify({
      ...snapshot,
      ...sharedLayout(layout),
      sidebar: { ...sidebar, pins },
      settings: saved,
      typography: 1,
    });
    const { local, session } = saveView(key, shared, JSON.stringify(snapshot));
    if (local) this.changedSettings = this.changedPins = false;
    else if (this.changedSettings || this.changedPins)
      this.notify("Couldn’t save preferences for this vault.", true);
    if (!local && !session) this.notify("Couldn’t remember this window’s layout.", true);
  };
  sidebar(patch: Partial<Sidebar>) {
    this.update({ sidebar: { ...this.version.sidebar, ...patch } });
  }
  pinGuide(root: string, pin: boolean) {
    const key = "damai.guides." + this.vault.key;
    const pins = new Set(strings(readView("localStorage", key), this.state.guides));
    if (pin) pins.add(root);
    else pins.delete(root);
    const guides = [...pins];
    this.update({
      guides,
      ...(!pin && this.state.guide?.root === root ? { guide: undefined } : {}),
    });
    try {
      localStorage.setItem(key, JSON.stringify(guides));
    } catch {
      this.notify("Couldn’t save guide shortcuts.", true);
    }
  }
  settings(patch: Settings) {
    this.update({ settings: { ...this.version.settings, ...validateSettings(patch) } });
  }
  error = (error: unknown) => {
    if (error instanceof DOMException && error.name === "AbortError") return;
    this.notify(
      error instanceof Error ? error.message : "This action could not be completed.",
      true,
    );
  };
  notify(body: string, alert = false, action?: string, onClick?: () => void) {
    clearTimeout(this.hintTimer);
    this.update({ hint: { body, alert, action, onClick } });
    if (!alert) this.hintTimer = window.setTimeout(this.dismiss, action ? 6200 : 2400);
  }
  dismiss = () => {
    clearTimeout(this.hintTimer);
    this.update({ hint: undefined });
  };
  layer(layer?: Layer) {
    this.update({ layer, leader: false });
  }
  registerJournalGuard(prepare: () => Promise<boolean>) {
    this.prepareJournalForSwitch = prepare;
    return () => {
      if (this.prepareJournalForSwitch === prepare) this.prepareJournalForSwitch = undefined;
    };
  }
  async switch(profile: Profile) {
    if (desktop) throw Error("Use Open folder on desktop.");
    // An import can commit several batches before it finishes. Never
    // navigate away from one, including a pick started during the flush.
    const checkTransfer = () => {
      if (this.state.transfer) throw Error("Finish the file transfer before switching vaults.");
    };
    checkTransfer();
    await this.documents.flush();
    if (this.prepareJournalForSwitch && !(await this.prepareJournalForSwitch())) return;
    checkTransfer();
    this.persist();
    rememberProfile(profile);
    localStorage.setItem("damai.v1.current", profile.id);
    location.assign(location.pathname + "?vault=" + encodeURIComponent(profile.id));
  }
}
