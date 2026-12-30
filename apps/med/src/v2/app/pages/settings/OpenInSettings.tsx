import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { useOpenInHosts } from "@/v2/app/use-settings-page";
import {
  RowButton,
  Select,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  Switch,
  field,
} from "@/v2/primitives/settings/SettingsParts";
import { motion } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";
import { browserFetch } from "@/web/data/live";
import { writeSetting, type SettingsFile } from "@/web/data/settings-file";

// Open in's settings: the kind of each code host in the sources' remotes,
// Sourcegraph's address, the editors to list, and other links. The host reads
// them from the settings file's `openIn` keys.

type Kind = "github" | "gitlab" | "off";
const KINDS: readonly { value: Kind; label: string }[] = [
  { value: "github", label: "GitHub" },
  { value: "gitlab", label: "GitLab" },
  { value: "off", label: "Leave out" },
];
const PLACES = "{host}, {owner}, {repo}, {ref}, {path}, and {line}";
const ADDRESS = /^https?:\/\/\S+$/;

const words = (value: unknown): Record<string, string> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : {};

export function OpenInSettings({ file }: { file: SettingsFile }) {
  const found = useOpenInHosts();
  const [error, setError] = useState<string | null>(null);
  const { settings } = file;
  const hosts = words(settings["openIn.hosts"]);
  const links = words(settings["openIn.links"]);
  const listed = Array.isArray(settings["openIn.editors"]) ? settings["openIn.editors"] : null;
  const write = (key: string, value: Parameters<typeof writeSetting>[1]) =>
    void writeSetting(key, value, browserFetch).then(
      () => setError(null),
      (reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "Med could not save the setting."),
    );
  const editors = found?.editors ?? [];
  // Unset, Open in lists each editor found, in Med's order.
  const shown = (listed ?? editors.map((editor) => editor.id)).filter((id) =>
    editors.some((editor) => editor.id === id),
  );
  const rank = (id: string) =>
    shown.includes(id)
      ? shown.indexOf(id)
      : shown.length + editors.findIndex((editor) => editor.id === id);
  return (
    <SettingsSection
      title="Open in"
      note="Where Open in sends a file's line. Med reads the code hosts from your repositories' remotes, and finds the editors on this Mac."
    >
      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          {error}
        </p>
      )}
      <SettingsGroup title="Code hosts">
        {!found && (
          <SettingsRow
            label={<span {...stylex.props(motion.delayed)}>Reading your remotes…</span>}
          />
        )}
        {found && found.hosts.length === 0 && (
          <SettingsRow
            label="No code hosts yet"
            note="A repository with a remote adds its host here."
          />
        )}
        {found?.hosts.map((entry) => {
          const chosen = hosts[entry.host] as Kind | undefined;
          const count = `${entry.repositories} ${entry.repositories === 1 ? "repository" : "repositories"}`;
          const note = chosen
            ? `${KINDS.find((kind) => kind.value === chosen)?.label ?? chosen} · ${count}`
            : entry.github
              ? `${entry.host === "github.com" ? "GitHub" : "GitHub Enterprise, found through its API"} · ${count}`
              : `Not recognised, so Open in leaves it out until you choose · ${count}`;
          return (
            <SettingsRow key={entry.host} label={entry.host} note={note}>
              <Select
                label={`Kind of ${entry.host}`}
                value={chosen ?? (entry.github ? "github" : "")}
                choices={KINDS}
                onChange={(value) => write("openIn.hosts", { ...hosts, [entry.host]: value })}
              />
            </SettingsRow>
          );
        })}
      </SettingsGroup>
      <SettingsGroup title="Code search">
        <SettingsRow
          label="Sourcegraph"
          note="Adds Sourcegraph to Open in, at the same line: its address, then the host, repository, and branch."
        >
          <AddressField
            label="Sourcegraph address"
            placeholder="https://sourcegraph.example.com"
            value={
              typeof settings["openIn.sourcegraph"] === "string"
                ? settings["openIn.sourcegraph"]
                : ""
            }
            onSave={(value) => write("openIn.sourcegraph", value)}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Editors">
        {!found && (
          <SettingsRow
            label={<span {...stylex.props(motion.delayed)}>Looking for editors…</span>}
          />
        )}
        {found && editors.length === 0 && (
          <SettingsRow
            label="No editors found"
            note="Med looks for VS Code, Cursor, Zed, and IntelliJ IDEA, on your PATH and in Applications."
          />
        )}
        {/* In Open in's order, the default first, then the ones left out. */}
        {editors
          .toSorted((a, b) => rank(a.id) - rank(b.id))
          .map((editor) => {
            const index = shown.indexOf(editor.id);
            return (
              <SettingsRow
                key={editor.id}
                label={editor.name}
                note={[
                  index === 0 ? "Default" : "",
                  editor.usage ? `Opens with ${editor.usage}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              >
                <span {...stylex.props(styles.controls)}>
                  {index > 0 && (
                    <RowButton
                      onClick={() =>
                        write("openIn.editors", [
                          editor.id,
                          ...shown.filter((id) => id !== editor.id),
                        ])
                      }
                    >
                      Make default
                    </RowButton>
                  )}
                  <Switch
                    label={`${editor.name} in Open in`}
                    on={index >= 0}
                    onToggle={() =>
                      write(
                        "openIn.editors",
                        index >= 0 ? shown.filter((id) => id !== editor.id) : [...shown, editor.id],
                      )
                    }
                  />
                </span>
              </SettingsRow>
            );
          })}
      </SettingsGroup>
      <SettingsGroup title="Other links">
        {Object.entries(links).map(([name, template]) => (
          <SettingsRow key={name} label={name} note={template}>
            <RowButton
              aria-label={`Remove ${name}`}
              onClick={() => {
                const next = { ...links };
                delete next[name];
                write("openIn.links", next);
              }}
            >
              Remove
            </RowButton>
          </SettingsRow>
        ))}
        <SettingsRow
          label="Add a link"
          note={`For any tool that takes a file and a line: a template with ${PLACES}.`}
          block
        >
          <NewLink
            taken={(name) => name in links}
            onAdd={(name, template) => write("openIn.links", { ...links, [name]: template })}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}

/** An address that saves on Enter or when it loses focus; empty turns it off. */
function AddressField({
  label,
  placeholder,
  value,
  onSave,
}: {
  label: string;
  placeholder: string;
  value: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  // A new value from the file replaces the draft.
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const valid = !draft.trim() || ADDRESS.test(draft.trim());
  const save = () => {
    const next = draft.trim().replace(/\/+$/, "");
    if (valid && next !== value) onSave(next);
  };
  return (
    <input
      type="url"
      aria-label={label}
      aria-invalid={!valid}
      placeholder={placeholder}
      value={draft}
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") save();
        if (event.key === "Escape") setDraft(value);
      }}
      {...stylex.props(field.input, styles.address, !valid && field.invalid)}
    />
  );
}

/** A new link: its name and its template; Add saves it. */
function NewLink({
  taken,
  onAdd,
}: {
  taken: (name: string) => boolean;
  onAdd: (name: string, template: string) => void;
}) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("");
  const ready = name.trim() !== "" && !taken(name.trim()) && ADDRESS.test(template.trim());
  return (
    <form
      {...stylex.props(styles.newLink)}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onAdd(name.trim(), template.trim());
        setName("");
        setTemplate("");
      }}
    >
      <input
        aria-label="Link name"
        placeholder="Name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        {...stylex.props(field.input, field.words, styles.name)}
      />
      <input
        aria-label="Link template"
        placeholder="https://code.example.com/{repo}/{ref}/{path}#L{line}"
        value={template}
        spellCheck={false}
        onChange={(event) => setTemplate(event.target.value)}
        {...stylex.props(field.input, styles.template)}
      />
      <RowButton type="submit" disabled={!ready}>
        Add
      </RowButton>
    </form>
  );
}

const styles = stylex.create({
  error: { margin: 0, marginBottom: 12, color: tokens.red, fontSize: 13 },
  controls: { display: "inline-flex", alignItems: "center", gap: 12, flexShrink: 0 },
  address: { width: "min(280px, 100%)" },
  newLink: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" },
  name: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 120,
    maxWidth: { default: 140, "@media (max-width: 520px)": "100%" },
  },
  template: { flexGrow: 2, flexShrink: 1, flexBasis: 180 },
});
