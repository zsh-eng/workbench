import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { useSourcesPage, type RegisteredSource } from "@/v2/app/use-sources-page";
import { Button, IconButton } from "@/v2/primitives/controls";
import { Page, PageHeading } from "@/v2/primitives/Page";
import { SettingsRow, SettingsSection } from "@/v2/primitives/settings/SettingsParts";
import { V2Icon } from "@/v2/theme/icons";
import { motion, text } from "@/v2/theme/shared";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { useDocumentTitle } from "@/web/data/document-title";
import { displayPath, since } from "@/web/data/setup";

interface SourcesPageProps {
  onOpenNotes?: () => void;
}

function indexNote(source: RegisteredSource): string | undefined {
  if (source.kind !== "vault" || !source.index) return undefined;
  if (source.index.error) return source.index.error;
  if (source.index.state === "indexing") return "Indexing…";
  const count = source.index.result?.notes ?? source.index.result?.files;
  return typeof count === "number" ? `${count} ${count === 1 ? "note" : "notes"}` : undefined;
}

/**
 * Registered Git repositories and Obsidian vaults, plus one-click discovery
 * and add-by-path. Removing a registration never touches files on disk.
 */
export function SourcesPage({ onOpenNotes }: SourcesPageProps) {
  useDocumentTitle("Sources", 3);
  const {
    sources,
    home,
    loaded,
    error,
    discovery,
    discovering,
    adding,
    clearPathError,
    pathError,
    busyId,
    discover,
    addSource,
    reindexSource,
    removeSource,
  } = useSourcesPage();
  const [pathInput, setPathInput] = useState("");
  const invalid = pathError?.path === pathInput;
  const addingPath = !!adding && !adding.kind;
  const [now] = useState(() => Date.now());

  const repos = sources.filter((entry) => entry.kind === "repo");
  const vaults = sources.filter((entry) => entry.kind === "vault");
  const registeredPaths = new Set(sources.map((entry) => entry.path));

  const foundRepos = (discovery?.repositories ?? []).filter(
    (entry) => !registeredPaths.has(entry.path),
  );
  const foundVaults = (discovery?.vaults ?? []).filter((entry) => !registeredPaths.has(entry.path));

  const submitPath = async (event: React.FormEvent) => {
    event.preventDefault();
    const ok = await addSource(pathInput);
    if (ok) setPathInput((current) => (current === pathInput ? "" : current));
  };

  return (
    <Page label="Sources">
      <PageHeading
        title="Sources"
        count={
          loaded ? `${sources.length} ${sources.length === 1 ? "source" : "sources"}` : undefined
        }
        lead="Git repositories and Obsidian vaults registered with Med. Removing a source never deletes files on disk."
      >
        <Button
          variant="outline"
          pill
          aria-busy={discovering}
          disabled={discovering}
          onClick={() => void discover(false)}
          xstyle={styles.scanButton}
        >
          <V2Icon name="refresh" size={13} xstyle={discovering && motion.spin} />
          <ActionLabel active={discovering} label="Scan computer" pending="Scanning…" />
        </Button>
      </PageHeading>

      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          {error}
        </p>
      )}

      <SettingsSection
        title="Repositories"
        note="Local Git repositories available for threads and reviews."
      >
        {repos.length === 0 ? (
          <p {...stylex.props(styles.empty, !loaded && motion.delayed)}>
            {loaded ? "No repositories registered yet." : "Loading repositories…"}
          </p>
        ) : (
          repos.map((repo) => (
            <SettingsRow key={repo.id} label={repo.name} note={displayPath(repo.path, home)}>
              <IconButton
                aria-label={`Remove ${repo.name}`}
                title="Remove registration"
                disabled={busyId === repo.id}
                onClick={() => void removeSource(repo.id)}
              >
                <V2Icon name="x" size={13} />
              </IconButton>
            </SettingsRow>
          ))
        )}
      </SettingsSection>

      <SettingsSection title="Obsidian vaults" note="Vaults open in Notes and ⌘K Open note.">
        {vaults.length === 0 ? (
          <p {...stylex.props(styles.empty, !loaded && motion.delayed)}>
            {loaded ? "No vaults registered yet." : "Loading vaults…"}
          </p>
        ) : (
          vaults.map((vault) => {
            const detail = indexNote(vault);
            const pathLabel = displayPath(vault.path, home);
            return (
              <SettingsRow
                key={vault.id}
                label={vault.name}
                note={detail ? `${pathLabel} · ${detail}` : pathLabel}
              >
                <div {...stylex.props(styles.rowActions)}>
                  {onOpenNotes && (
                    <Button variant="ghost" pill onClick={onOpenNotes} xstyle={styles.smallBtn}>
                      Open notes
                    </Button>
                  )}
                  <IconButton
                    aria-label={`Reindex ${vault.name}`}
                    title="Reindex vault"
                    disabled={busyId === vault.id}
                    onClick={() => void reindexSource(vault.id)}
                  >
                    <V2Icon name="refresh" size={14} />
                  </IconButton>
                  <IconButton
                    aria-label={`Remove ${vault.name}`}
                    title="Remove registration"
                    disabled={busyId === vault.id}
                    onClick={() => void removeSource(vault.id)}
                  >
                    <V2Icon name="x" size={13} />
                  </IconButton>
                </div>
              </SettingsRow>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection
        title="Add a folder"
        note="Enter the path to a Git repository or Obsidian vault."
      >
        <form onSubmit={(event) => void submitPath(event)} {...stylex.props(styles.addForm)}>
          <input
            type="text"
            aria-label="Folder path"
            aria-invalid={invalid}
            aria-describedby={invalid ? "folder-path-error" : undefined}
            placeholder="~/code/project or ~/Obsidian/Vault"
            value={pathInput}
            onChange={(event) => {
              clearPathError();
              setPathInput(event.target.value);
            }}
            {...stylex.props(text.mono, styles.input)}
          />
          <Button
            type="submit"
            variant="primary"
            aria-busy={addingPath}
            disabled={!pathInput.trim() || adding !== null}
            xstyle={styles.addBtn}
          >
            <ActionLabel active={addingPath} label="Add" pending="Adding…" />
          </Button>
        </form>
        {pathError && (
          <p role="alert" id="folder-path-error" {...stylex.props(styles.error)}>
            {invalid ? pathError.message : `Couldn’t add ${pathError.path}. ${pathError.message}`}
          </p>
        )}
      </SettingsSection>

      {discovery && (
        <SettingsSection
          title="Found on this computer"
          note={
            foundRepos.length === 0 && foundVaults.length === 0
              ? "Everything found is already registered."
              : "Click Add to register a repository or vault."
          }
        >
          {foundRepos.slice(0, 12).map((entry) => {
            const age = since(entry.activity, now);
            const pathLabel = displayPath(entry.path, discovery.home);
            const meta = [pathLabel, entry.branch, age].filter(Boolean).join(" · ");
            return (
              <SettingsRow key={entry.path} label={entry.name} note={meta}>
                <Button
                  variant="outline"
                  pill
                  aria-busy={adding?.path === entry.path && !!adding.kind}
                  disabled={adding !== null}
                  onClick={() => void addSource(entry.path, "repo")}
                  xstyle={styles.smallBtn}
                >
                  <ActionLabel
                    active={adding?.path === entry.path && !!adding.kind}
                    label="Add"
                    pending="Adding…"
                  />
                </Button>
              </SettingsRow>
            );
          })}
          {foundVaults.slice(0, 12).map((entry) => {
            const age = since(entry.activity, now);
            const pathLabel = displayPath(entry.path, discovery.home);
            const meta = [pathLabel, "Obsidian vault", age].filter(Boolean).join(" · ");
            return (
              <SettingsRow key={entry.path} label={entry.name} note={meta}>
                <Button
                  variant="outline"
                  pill
                  aria-busy={adding?.path === entry.path && !!adding.kind}
                  disabled={adding !== null}
                  onClick={() => void addSource(entry.path, "vault")}
                  xstyle={styles.smallBtn}
                >
                  <ActionLabel
                    active={adding?.path === entry.path && !!adding.kind}
                    label="Add"
                    pending="Adding…"
                  />
                </Button>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      )}
    </Page>
  );
}

// Both labels share a cell. A slow scan still has a visible status with
// reduced motion, and a quick one doesn't change either label or width.
function ActionLabel({
  active,
  label,
  pending,
}: {
  active: boolean;
  label: string;
  pending: string;
}) {
  return (
    <span {...stylex.props(styles.labels)}>
      <span {...stylex.props(styles.label, active && motion.untilDelayed)}>{label}</span>
      <span {...stylex.props(styles.label, active ? motion.delayed : styles.hidden)}>
        {pending}
      </span>
    </span>
  );
}

const styles = stylex.create({
  labels: { display: "inline-grid", placeItems: "center" },
  label: { gridColumn: "1", gridRow: "1" },
  hidden: { visibility: "hidden" },
  scanButton: { height: 30, paddingBlock: 0, paddingInline: 10, gap: 6, fontSize: 12.5 },
  error: { overflowWrap: "anywhere", margin: 0, color: tokens.red, fontSize: 13, lineHeight: 1.5 },
  empty: {
    display: "flex",
    alignItems: "center",
    boxSizing: "border-box",
    minHeight: 64,
    margin: 0,
    paddingBlock: 12,
    color: tokens.muted,
    fontSize: 13,
  },
  rowActions: { display: "flex", alignItems: "center", gap: 4, flexShrink: 0 },
  smallBtn: { height: 28, paddingBlock: 0, paddingInline: 10, fontSize: 12.5 },
  addForm: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingTop: 12,
  },
  input: {
    flex: "1",
    minWidth: 0,
    height: 34,
    paddingBlock: 0,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    borderRadius: radius.sm,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontFamily: font.mono,
    fontSize: 12.5,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
  addBtn: { height: 34, paddingBlock: 0, paddingInline: 14, fontSize: 13, flexShrink: 0 },
});
