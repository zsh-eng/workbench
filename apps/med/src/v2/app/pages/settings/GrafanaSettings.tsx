import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { keychainCommand, type GrafanaSite } from "@/shared/charts";
import { useGrafanaSites } from "@/v2/app/use-settings-page";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { LoadingText } from "@/v2/primitives/LoadingText";
import { ActionLabel } from "@/v2/primitives/controls";
import { Segmented } from "@/v2/primitives/Segmented";
import {
  RowButton,
  SettingsRow,
  SettingsSection,
  field,
} from "@/v2/primitives/settings/SettingsParts";
import { font, tokens } from "@/v2/theme/tokens.stylex";
import { connectGrafana, removeGrafana } from "@/web/data/charts";
import type { SettingsFile } from "@/web/data/settings-file";

// The Grafanas that charts in replies read panels from. Each address is a
// setting (`grafana.sites`). Its token stays in a Keychain item that the
// settings name (`grafana.keychain`), or goes to Med's host, which keeps it in
// a file of its own that no page reads back. `med grafana` does the same.

const message = (reason: unknown) =>
  reason instanceof Error ? reason.message : "Med could not reach Grafana.";

/** An address as its host and any path, for a row's label. */
const shortAddress = (address: string) => address.replace(/^https?:\/\//, "");

function connectedText({ organization, version }: { organization?: string; version?: string }) {
  const parts = [organization && `Connected to ${organization}`, version && `Grafana ${version}`];
  return parts.filter(Boolean).join(" · ") || "Connected";
}

export function GrafanaSettings({ file }: { file: SettingsFile }) {
  const { sites, setSites, failure, setFailure } = useGrafanaSites(
    JSON.stringify(file.settings["grafana.sites"] ?? []),
  );
  const [checks, setChecks] = useState<Record<string, string | null>>({});
  const check = async (address: string) => {
    setChecks((last) => ({ ...last, [address]: null }));
    try {
      const answer = await connectGrafana(address);
      setChecks((last) => ({ ...last, [address]: connectedText(answer) }));
    } catch (reason) {
      setChecks((last) => ({ ...last, [address]: message(reason) }));
    }
  };
  const remove = async (address: string) => {
    try {
      setSites((await removeGrafana(address)).sites);
    } catch (reason) {
      setFailure(message(reason));
    }
  };
  return (
    <SettingsSection
      title="Grafana"
      note="Charts in replies can draw Grafana panels. Med reads them with a token that stays on this computer: it never goes into a transcript or to an agent."
    >
      {failure && (
        <p role="alert" {...stylex.props(styles.error, styles.failure)}>
          {failure}
        </p>
      )}
      {sites?.map((site) => (
        <SettingsRow
          key={site.address}
          label={shortAddress(site.address)}
          note={
            checks[site.address] === null ? (
              <LoadingText>Checking…</LoadingText>
            ) : (
              (checks[site.address] ??
              (site.keychain
                ? `Token in Keychain item ${site.keychain}`
                : site.token
                  ? `Token ending ${site.hint}`
                  : "No token: add one below to draw its panels."))
            )
          }
        >
          <div {...stylex.props(styles.controls)}>
            {site.token && (
              <RowButton
                disabled={checks[site.address] === null}
                onClick={() => void check(site.address)}
              >
                Check
              </RowButton>
            )}
            <RowButton
              aria-label={`Remove ${shortAddress(site.address)}`}
              onClick={() => void remove(site.address)}
            >
              Remove
            </RowButton>
          </div>
        </SettingsRow>
      ))}
      {sites && (
        <Connect
          first={sites.length === 0}
          onConnected={(site, text) => {
            setSites((last) => [
              ...(last ?? []).filter((entry) => entry.address !== site.address),
              site,
            ]);
            setChecks((last) => ({ ...last, [site.address]: text }));
          }}
        />
      )}
    </SettingsSection>
  );
}

type TokenFrom = "keychain" | "paste";
const FROM: readonly { value: TokenFrom; label: string }[] = [
  { value: "keychain", label: "In my Keychain" },
  { value: "paste", label: "Paste it here" },
];

/** A new Grafana: its address, and a Keychain item or a pasted token. */
function Connect({
  first,
  onConnected,
}: {
  first: boolean;
  onConnected: (site: GrafanaSite, text: string) => void;
}) {
  const [address, setAddress] = useState("");
  const [from, setFrom] = useState<TokenFrom>("keychain");
  const [token, setToken] = useState("");
  const [item, setItem] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useExpiringState<true>(1500);
  const secret = from === "keychain" ? item : token;
  const ready = ADDRESS.test(address.trim()) && secret.trim() !== "" && !busy;
  const command = keychainCommand(item.trim() || "grafana-acme");
  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      // The clipboard can refuse a write.
    }
  };
  const connect = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await connectGrafana(
        address.trim(),
        from === "keychain" ? { keychain: item.trim() } : { token: token.trim() },
      );
      onConnected(answer.site, connectedText(answer));
      setAddress("");
      setToken("");
      setItem("");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      block
      label={first ? "Connect a Grafana" : "Add another Grafana"}
      note="A service account token with the Viewer role is enough. In Grafana: Administration → Users and access → Service accounts → Add service account, then Add service account token."
    >
      <span {...stylex.props(styles.choice)}>
        <Segmented
          label="Where the token is"
          options={FROM}
          value={from}
          onChange={(value) => {
            setFrom(value);
            setError(null);
          }}
        />
      </span>
      {from === "keychain" && (
        <div {...stylex.props(styles.steps)}>
          <p {...stylex.props(styles.step)}>
            Add the token to your Keychain once, in Terminal. It asks for the token, so it stays out
            of your shell's history:
          </p>
          <div {...stylex.props(styles.command)}>
            <code {...stylex.props(styles.code)}>{command}</code>
            <RowButton onClick={() => void copyCommand()}>{copied ? "Copied" : "Copy"}</RowButton>
          </div>
          <p {...stylex.props(styles.step)}>
            Then name the item here. Med reads the token from the Keychain when a chart needs it,
            and keeps no copy.
          </p>
        </div>
      )}
      <form
        {...stylex.props(styles.form)}
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <input
          type="url"
          aria-label="Grafana address"
          placeholder="https://grafana.example.com"
          value={address}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setAddress(event.target.value)}
          {...stylex.props(field.input, styles.address)}
        />
        {from === "keychain" ? (
          <input
            type="text"
            aria-label="Keychain item"
            placeholder="grafana-acme"
            value={item}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setItem(event.target.value)}
            {...stylex.props(field.input, styles.token)}
          />
        ) : (
          <input
            type="password"
            aria-label="Grafana token"
            placeholder="glsa_…"
            value={token}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setToken(event.target.value)}
            {...stylex.props(field.input, styles.token)}
          />
        )}
        <RowButton type="submit" disabled={!ready}>
          <ActionLabel active={busy} label="Connect" pending="Checking…" />
        </RowButton>
      </form>
      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          {error}
        </p>
      )}
    </SettingsRow>
  );
}

const ADDRESS = /^https?:\/\/\S+$/;

const styles = stylex.create({
  error: { margin: 0, color: tokens.red, fontSize: 13, lineHeight: 1.5 },
  failure: { marginBottom: 12 },
  controls: { display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 },
  choice: { display: "inline-flex", alignSelf: "flex-start" },
  steps: { display: "flex", flexDirection: "column", gap: 8 },
  step: { margin: 0, color: tokens.muted, fontSize: 13, lineHeight: 1.5 },
  command: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  code: {
    flexGrow: 1,
    minWidth: 0,
    paddingBlock: 6,
    paddingInline: 10,
    overflowX: "auto",
    whiteSpace: "nowrap",
    borderRadius: "11.2px",
    backgroundColor: tokens.fill,
    color: tokens.text,
    fontFamily: font.mono,
    fontSize: 12.5,
  },
  form: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
  address: { flexGrow: 2, flexShrink: 1, flexBasis: 220 },
  token: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
});
