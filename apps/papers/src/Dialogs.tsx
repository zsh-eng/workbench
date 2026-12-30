import { QuickNote } from "./notes/QuickNote";
import { useState, useSyncExternalStore } from "react";
import {
  Check,
  Cloud,
  Download,
  FileUp,
  SquarePen,
  Folder,
  HardDrive,
  LogOut,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Moon,
  Upload,
} from "lucide-react";
import {
  articleRef,
  recoveryLabels,
  descendants,
  sortFolders,
  newRow,
  sizeLabel,
  type Folder as Group,
  type Paper,
} from "./model";
import { Commands, SwitchPaper, Shortcuts } from "./Quick";
import { Modal, download } from "./ui";
import { Cover, coverCount, seed } from "./Cover";
import { routeTo, usePapers, type Popup } from "./context";
import { syncLabel } from "./Navigation";
import { pack } from "./archive";
import type { SyncStatus } from "@zsh-eng/local-sync";

function Edit({
  paper,
  close,
  suggestions,
}: {
  paper: Paper;
  close: () => void;
  suggestions?: boolean;
}) {
  const { library, run, data } = usePapers();
  const [base] = useState(() =>
    suggestions ? (data.papers.find((item) => item.id === paper.id) ?? paper) : paper,
  );
  const [p, set] = useState(paper);
  const [authors, people] = useState(paper.authors.join("; "));
  const [tags, labels] = useState(paper.tags.join(", "));
  const field = (key: "title" | "coverTitle" | "year" | "venue" | "doi" | "url" | "abstract") => ({
    value: p[key] ?? "",
    onChange: (e: { target: { value: string } }) => set({ ...p, [key]: e.target.value }),
  });
  const changeCover = () => set({ ...p, cover: ((p.cover ?? seed(p)) + 1) % coverCount });
  return (
    <Modal
      title={suggestions ? "Review Helium suggestions" : "Paper details"}
      close={close}
      className="paper-form"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const split = (value: string, by: string) =>
            value
              .split(by)
              .map((s) => s.trim())
              .filter(Boolean);
          const changes = {
            title: p.title.trim(),
            authors: authors === paper.authors.join("; ") ? paper.authors : split(authors, ";"),
            tags: tags === paper.tags.join(", ") ? paper.tags : split(tags, ","),
            venue: p.venue,
            year: p.year,
            coverTitle: p.coverTitle?.trim(),
            url: p.url,
            abstract: p.abstract,
            doi: p.doi,
            cover: p.cover,
          };
          const changed = Object.fromEntries(
            Object.entries(changes).filter(
              ([key, value]) => JSON.stringify(base[key as keyof Paper]) !== JSON.stringify(value),
            ),
          );
          if (
            !Object.keys(changed).length ||
            (await run(library.patch("papers", p.id, changed, base), "Details saved"))
          )
            close();
        }}
      >
        {suggestions && (
          <p>
            Review these details against the PDF. Your library record changes only when you save.
          </p>
        )}
        <div className="edit-header">
          <div>
            <button
              className="cover-preview"
              type="button"
              aria-label="Change cover"
              onClick={changeCover}
            >
              <Cover paper={p} />
            </button>
            <button type="button" className="quiet" onClick={changeCover}>
              <Palette />
              Color
            </button>
          </div>
          <div className="stack">
            <label>
              Full title
              <textarea {...field("title")} data-focus required rows={3} maxLength={3000} />
            </label>
            <label>
              Cover title
              <input
                {...field("coverTitle")}
                placeholder={
                  paper.shortTitle && paper.shortTitle.length <= 72 ? paper.shortTitle : "Automatic"
                }
                maxLength={72}
              />
            </label>
            <label>
              Authors
              <input
                value={authors}
                onChange={(e) => people(e.target.value)}
                placeholder="Separate names with a semicolon"
              />
            </label>
          </div>
        </div>
        <div className="pair">
          <label>
            Year
            <input {...field("year")} maxLength={12} />
          </label>
          <label>
            Publication
            <input {...field("venue")} />
          </label>
        </div>
        <label>
          Tags
          <input
            value={tags}
            onChange={(e) => labels(e.target.value)}
            placeholder="Separate tags with a comma"
          />
        </label>
        <details open={suggestions}>
          <summary>Source and abstract</summary>
          <label>
            DOI
            <input {...field("doi")} />
          </label>
          <label>
            URL
            <input {...field("url")} type="url" />
          </label>
          <label>
            Abstract
            <textarea {...field("abstract")} rows={5} />
          </label>
        </details>
        <div className="actions">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!p.title.trim()}>
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Directory({
  folder,
  parent,
  close,
}: {
  folder?: Group;
  parent?: string;
  close: () => void;
}) {
  const { data, library, run } = usePapers();
  const [name, set] = useState(folder?.name ?? "");
  const [under, move] = useState(folder?.parentId ?? parent ?? "");
  const blocked = folder ? descendants(data.folders, folder.id) : new Set<string>();
  return (
    <Modal title={folder ? "Edit folder" : "New folder"} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const changes = { name: name.trim(), parentId: under || undefined };
          const success = await run(
            folder
              ? library.patch("folders", folder.id, changes)
              : library.put("folders", { ...newRow(), ...changes }),
            folder ? "Folder updated" : "Folder created",
          );
          if (success) close();
        }}
      >
        <label>
          Name
          <input
            data-focus
            value={name}
            onChange={(e) => set(e.target.value)}
            placeholder="Folder name"
            maxLength={150}
            required
          />
        </label>
        <label>
          Location
          <select value={under} onChange={(e) => move(e.target.value)}>
            <option value="">Library</option>
            {sortFolders(data.folders)
              .filter(({ item }) => !blocked.has(item.id))
              .map(({ item, depth }) => (
                <option key={item.id} value={item.id}>
                  {"　".repeat(depth) + item.name}
                </option>
              ))}
          </select>
        </label>
        <div className="actions">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!name.trim()}>
            {folder ? "Save changes" : "Create folder"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Folders({ paper, close }: { paper: Paper; close: () => void }) {
  const { data, library, run, show } = usePapers();
  const [filter, set] = useState("");
  const [chosen, change] = useState(
    new Set(data.links.filter((l) => l.paperId === paper.id).map((l) => l.folderId)),
  );
  return (
    <Modal title="Organize in folders" close={close}>
      <p>{paper.title}</p>
      <input
        data-focus
        type="search"
        aria-label="Find a folder"
        placeholder="Find a folder"
        value={filter}
        onChange={(e) => set(e.target.value)}
      />
      <div className="checks">
        {sortFolders(data.folders)
          .filter(({ item }) => item.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
          .map(({ item, depth }) => (
            <label key={item.id} style={{ paddingLeft: (filter ? 0 : depth) * 14 + 6 }}>
              <Folder />
              {item.name}
              <input
                type="checkbox"
                checked={chosen.has(item.id)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(item.id);
                  else next.delete(item.id);
                  change(next);
                }}
              />
            </label>
          ))}
        {!data.folders.length && (
          <button className="quiet" onClick={() => show({ type: "folder" })}>
            Create a folder
          </button>
        )}
      </div>
      <div className="actions">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          onClick={async () => {
            if (await run(library.setFolders(paper.id, [...chosen]), "Folders saved")) close();
          }}
        >
          Done
        </button>
      </div>
    </Modal>
  );
}
const noStatus = (): SyncStatus | undefined => undefined;
const idle = () => () => {};
function SourceReview({ close }: { close: () => void }) {
  const { data } = usePapers();
  const papers = new Map(data.papers.map((p) => [p.id, p]));
  const groups = [
    [
      "Missing originals",
      data.editions.filter((e) => e.missing),
      "Cached text and annotations are kept where available. Open an entry to attach a replacement.",
    ],
    [
      "Recovered copies",
      data.editions
        .filter((e) => e.recovered)
        .sort(
          (a, b) =>
            Number(b.recovery?.match === "variant") - Number(a.recovery?.match === "variant"),
        ),
      "These are replacement copies. Check the edition and any highlights against the source.",
    ],
    [
      "PDFs without a saved article",
      data.editions.filter((e) => e.pdf && !articleRef(e)),
      "Papers can read the embedded text in a PDF. Scans may need an attached Markdown version.",
    ],
  ] as const;
  if (!groups.some(([, list]) => list.length)) return null;
  return (
    <section className="source-review">
      <h3>Source files</h3>
      {groups.map(([label, editions, hint]) =>
        !editions.length ? null : (
          <details key={label}>
            <summary>
              {label} <span>{editions.length}</span>
            </summary>
            <p>{hint}</p>
            <div>
              {editions.map((e) => (
                <a
                  key={e.id}
                  onClick={close}
                  href={routeTo(e.paperId) + "?edition=" + encodeURIComponent(e.id)}
                >
                  <strong>{papers.get(e.paperId)?.title ?? e.title}</strong>
                  <small>
                    {e.recovery && recoveryLabels[e.recovery.match] + " · "}
                    {e.missing ?? e.recovered ?? e.pdf?.name}
                    {e.missing && e.text ? " · Text saved" : ""}
                  </small>
                </a>
              ))}
            </div>
          </details>
        ),
      )}
    </section>
  );
}
function quantity(n: number, noun: string) {
  return n.toLocaleString() + " " + noun + (n === 1 ? "" : "s");
}
function fileCount(n: number, total: number) {
  return total === 1 && n === 1 ? "1 file" : n.toLocaleString() + " of " + quantity(total, "file");
}
function Settings({ close, pick }: { close: () => void; pick: () => void }) {
  const { data, show, session, run, library, changeTheme, theme, offline, install, update } =
    usePapers();
  const { sync, userId, login, logout } = session;
  const status = useSyncExternalStore(sync?.subscribe ?? idle, sync?.getSnapshot ?? noStatus);
  const [progress, set] = useState("");
  const [persistent, persist] = useState<boolean>();
  const files = data.fileRefs;
  const count = files.filter((f) => data.available.has(f.id)).length;
  const backed = files.filter((f) => data.available.get(f.id)?.uploaded).length;
  const bytes = files.reduce((n, f) => n + (data.available.has(f.id) ? f.size : 0), 0);
  const user = status && "user" in status.auth ? status.auth.user : undefined;
  async function backup() {
    library.requireRestored();
    const drafts = await library.raw.table("noteDrafts").count();
    if (
      drafts &&
      !window.confirm(
        "You have " +
          drafts +
          " local " +
          (drafts === 1 ? "draft" : "drafts") +
          ". Only saved notes are included. Resume drafts in Highlights & notes to save them. Export saved changes now?",
      )
    )
      return;
    set("Preparing…");
    try {
      const archive = await pack(
        await library.all(),
        (f) => library.file(f),
        (n, total) => {
          if (n % 16 === 0) set(n + " / " + total);
        },
      );
      download(archive, "Papers " + new Date().toISOString().slice(0, 10) + ".papers");
    } finally {
      set("");
    }
  }
  return (
    <Modal title="Library settings" close={close} className="settings">
      <section>
        <h3>
          <HardDrive />
          Offline library
        </h3>
        <p>
          {quantity(data.papers.length, "paper")} · {quantity(data.marks.length, "annotation")} ·{" "}
          {quantity(data.notes.length, "note")}
        </p>
        <p>
          {fileCount(count, files.length)} on this device · {sizeLabel(bytes)}
          <br />
          {offline === null
            ? "Checking offline access…"
            : offline
              ? "App ready offline"
              : "App files unavailable offline. Reconnect and reload."}
        </p>
        {update && library.beforeLeave && <p>Finish your note before updating Papers.</p>}
        <div className="button-row">
          {install && (
            <button className="secondary" onClick={install}>
              <Download />
              Install
            </button>
          )}
          {update && (
            <button className="secondary" disabled={!!library.beforeLeave} onClick={update}>
              <RotateCcw />
              Update Papers
            </button>
          )}
          {navigator.storage?.persist && (
            <button
              className="secondary"
              onClick={() => void run(navigator.storage.persist().then(persist))}
            >
              <ShieldCheck />
              Keep on device
            </button>
          )}
        </div>
        {persistent !== undefined && (
          <p>
            {persistent
              ? "This browser granted persistent storage."
              : "Your browser may reclaim space. Keep a library backup."}
          </p>
        )}
      </section>
      <section>
        <h3>
          <Cloud />
          {syncLabel(status)}
        </h3>
        {userId ? (
          <>
            <p>
              {user?.email || user?.name || "Workbench account"} · {data.pending} pending changes
              <br />
              {fileCount(backed, files.length)} synced
            </p>
            {status?.failure && (
              <p role="alert">
                {"message" in status.failure ? status.failure.message : status.failure.kind}
              </p>
            )}
            <div className="button-row">
              {status?.auth.status === "expired" ? (
                <button className="secondary" onClick={login}>
                  Sign in again
                </button>
              ) : (
                <button
                  className="secondary"
                  disabled={status?.running}
                  onClick={() => void sync?.syncNow()}
                >
                  <RefreshCw />
                  Sync now
                </button>
              )}
              {logout && (
                <button className="secondary" onClick={() => void run(logout())}>
                  <LogOut />
                  Sign out
                </button>
              )}
            </div>
            <p>Signing out leaves your account library on this device for your next sign-in.</p>
          </>
        ) : (
          <>
            <p>
              {login
                ? "Your local library stays here. Sign in to open a separate synced library. To copy local items across, export them first and import the file there."
                : "This library lives only in this browser. Export a backup before clearing site data."}
            </p>
            {login && (
              <button className="secondary" onClick={login}>
                Sign in to Workbench
              </button>
            )}
          </>
        )}
      </section>
      <section>
        <h3>Library backup</h3>
        {!data.restored && <p>Import and export will be available after the first record sync.</p>}
        <p>
          Save the library, including original files and saved notes. Local drafts stay on this
          device. Importing adds missing items and keeps existing edits.
        </p>
        <div className="button-row">
          <button
            className="secondary"
            onClick={() => void run(backup())}
            disabled={!data.restored || !!progress || count < files.length}
          >
            <Download />
            {progress || "Export library"}
          </button>
          <button className="secondary" disabled={!data.restored} onClick={pick}>
            <Upload />
            Import
          </button>
        </div>
      </section>
      <SourceReview close={close} />
      <section className="button-row">
        <button className="secondary" onClick={() => show({ type: "commands" })}>
          Commands
        </button>
        <button className="secondary" onClick={() => show({ type: "keys" })}>
          Keyboard shortcuts <kbd>?</kbd>
        </button>
      </section>
      <section>
        <h3>Appearance</h3>
        <div className="button-row">
          {(
            [
              ["system", "System", Monitor],
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              className="secondary"
              aria-pressed={theme === key}
              key={key}
              onClick={() => changeTheme(key)}
            >
              <Icon />
              {label}
              {theme === key && <Check />}
            </button>
          ))}
        </div>
      </section>
    </Modal>
  );
}
export function Dialogs({ popup, pick }: { popup: Popup; pick: () => void }) {
  const { show, session } = usePapers();
  const close = () => show(null);
  if (popup.type === "commands") return <Commands close={close} />;
  if (popup.type === "keys") return <Shortcuts close={close} />;
  if (popup.type === "switch") return <SwitchPaper close={close} />;
  if (popup.type === "paper") return <Edit {...popup} close={close} />;
  if (popup.type === "folder") return <Directory {...popup} close={close} />;
  if (popup.type === "members") return <Folders paper={popup.paper} close={close} />;
  if (popup.type === "write") return <QuickNote draft={popup.draft} close={close} />;
  if (popup.type === "settings") return <Settings close={close} pick={pick} />;
  return (
    <Modal title="Add to your library" close={close}>
      <button className="dropbox" onClick={pick}>
        <FileUp />
        <strong>Choose files or drop them here</strong>
        <span>PDF, Markdown, HTML, plain text or a .papers library</span>
      </button>
      <button className="secondary quick-create" onClick={() => show({ type: "write" })}>
        <SquarePen /> New note
      </button>
      <p>
        {session.userId
          ? "New items sync with your Workbench account."
          : "New items will stay in this browser."}{" "}
        Existing items and annotations are kept.
      </p>
    </Modal>
  );
}
