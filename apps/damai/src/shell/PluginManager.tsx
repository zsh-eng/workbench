import { useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { desktop } from "../desktop";
import {
  pluginAvailable,
  setPluginEnabled,
  useDisabledPlugins,
  type OptionalPlugin,
} from "../pluginPreferences";
import type { Controller } from "./controller";

const catalog = [
  {
    id: "journal",
    name: "Journal",
    summary: "Keep a daily log of notes, photos and audio.",
    when: "Opening Journal",
    detail:
      "Journal has its own local storage. Choose Files in Journal to browse documents, daily notes and attachments. Turning it off keeps your entries and any open drafts. Manage Journal sync separately in Journal.",
  },
  {
    id: "guides",
    name: "Guides",
    summary: "Read folders as guides with chapters and margin notes.",
    when: "Opening a pinned guide on desktop",
    detail:
      "Right-click a folder and choose Pin as guide. Its Markdown files and one level of subfolders become pages and sections. Switch to Article for a quieter view. Turning Guides off keeps your files, shortcuts and reading positions.",
  },
  {
    id: "pdf",
    name: "PDF viewer",
    summary: "Open PDFs in the workspace.",
    when: "Opening a PDF",
    detail:
      "Zoom, move between pages and open the same document in two panes. When the viewer is off, you can still download the original file.",
  },
  {
    id: "properties",
    name: "Properties",
    summary: "Edit YAML frontmatter inline or in the inspector.",
    when: "Opening a note with frontmatter",
    detail:
      "Edit a field above the note or in the inspector. Turning this off shows the original YAML as plain text.",
  },
  {
    id: "formatter",
    name: "Formatter",
    summary: "Format Markdown and fenced code blocks.",
    when: "Running a format command",
    detail:
      "The formatter runs locally. Format the whole note or only the fenced code block under your cursor. Undo reverses a format in one step.",
  },
  {
    id: "zip",
    name: "ZIP export",
    summary: "Export notes and attachments with their folder structure.",
    when: "Choosing Export vault",
    detail:
      "Folder paths stay intact. This export includes current files only. For version history and Trash, use a full vault backup.",
  },
  {
    id: "hosted",
    name: "Workbench sync",
    summary: "Allow setup for a managed vault. Sync starts after pairing.",
    when: "Selecting Workbench in Sync and agents",
    detail:
      "Enabling the plugin makes the connection option available. It never signs you in or sends your notes. Existing connections are managed in Sync and agents.",
  },
] as const satisfies readonly {
  id: OptionalPlugin;
  name: string;
  summary: string;
  when: string;
  detail: string;
}[];
type Item = (typeof catalog)[number];

export default function PluginManager({ c }: { c: Controller }) {
  const disabled = useDisabledPlugins();
  const [filter, select] = useState("All");
  const [query, search] = useState("");
  const [focus, show] = useState<Item>();
  const [error, report] = useState("");
  const sync = c.w.sync;
  const connected = !!useSyncExternalStore(sync.subscribe, sync.snapshot).binding?.hub.hosted;
  const enabled = (item: Item) => !disabled.has(item.id);
  const items = catalog.filter(
    (item) =>
      pluginAvailable(item.id) &&
      (item.id !== "guides" || !c.w.state.mobile) &&
      (filter === "All" || (filter === "Enabled") === enabled(item)) &&
      (item.name + " " + item.summary + " " + item.when)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const toggle = (item: Item) => (
    <button
      type="button"
      role="switch"
      aria-label={item.name}
      aria-checked={enabled(item)}
      className="pm-switch"
      onClick={() => {
        try {
          setPluginEnabled(item.id, !enabled(item));
          report("");
        } catch {
          report("Local storage is unavailable. Your settings haven’t changed.");
        }
      }}
    >
      <span />
    </button>
  );
  return (
    <div className="pm">
      {error && <p role="alert">{error}</p>}
      {focus ? (
        <>
          <button className="pm-back" onClick={() => show(undefined)}>
            All plugins
          </button>
          <div className="pm-detail">
            <h3>{focus.name}</h3>
            {toggle(focus)}
          </div>
          <p className="pm-description">
            {desktop && focus.id === "zip"
              ? "Export up to 128 MiB of notes and attachments. Trash and hidden files are skipped."
              : focus.detail}
          </p>
          <dl>
            <dt>Loads when</dt>
            <dd>{focus.when}</dd>
            <dt>Available to</dt>
            <dd>{desktop ? "Damai Desktop on this Mac" : "This browser profile"}</dd>
          </dl>
          {focus.id === "hosted" && (
            <button
              className="pm-back"
              onClick={() => c.w.layer({ type: "preferences", page: "sync" })}
            >
              Sync and agents
            </button>
          )}
        </>
      ) : (
        <>
          <div className="pm-toolbar">
            <div className="pm-tabs" role="group" aria-label="Filter plugins">
              {["All", "Enabled", "Disabled"].map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === filter}
                  onClick={() => select(name)}
                >
                  {name}
                </button>
              ))}
            </div>
            <label className="pm-search">
              <input
                placeholder="Search plugins"
                aria-label="Search plugins"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {query && (
                <button aria-label="Clear search" onClick={() => search("")}>
                  <X size={14} />
                </button>
              )}
            </label>
          </div>
          <div className="pm-list">
            {items.map((item) => (
              <div className="pm-row" key={item.id}>
                <button
                  type="button"
                  className="pm-open"
                  onClick={() => show(item)}
                  aria-label={item.name + " details"}
                >
                  <span className="pm-copy">
                    <strong>{item.name}</strong>
                    <span>
                      {item.id === "hosted" && connected
                        ? "Controls setup for new vaults. Your current connection stays active."
                        : item.summary}
                    </span>
                  </span>
                </button>
                {toggle(item)}
              </div>
            ))}
            {!items.length && (
              <div className="pm-empty">
                <strong>
                  {query ? "No matching plugins" : "No " + filter.toLowerCase() + " plugins"}
                </strong>
                <button
                  onClick={() => {
                    select("All");
                    search("");
                  }}
                >
                  Show all plugins
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
