import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import {
  AUTO_COMPACT_AGENTS,
  AUTO_COMPACT_CHOICES,
  autoCompactKey,
  autoCompactOf,
} from "@/shared/agent-defaults";
import { tokenCount } from "@/v2/app/panels/UsageRows";
import { Select, SettingsRow, SettingsSection } from "@/v2/primitives/settings/SettingsParts";
import { tokens } from "@/v2/theme/tokens.stylex";
import { browserFetch } from "@/web/data/live";
import { useAgentPresets } from "@/web/data/owned-session";
import { writeSetting, type SettingsFile } from "@/web/data/settings-file";

/** When each agent takes a change: Claude Code and Codex as they start, Pi
 * and Antigravity at a turn's end (agent-defaults.ts). */
const TAKES: Record<string, string> = {
  claude: "From its next session",
  codex: "From its next session",
  pi: "Med compacts after a turn past it",
  agy: "Med compacts after a turn past it",
};

/** Each agent installed here, and where it compacts its context. */
export function AgentSettings({ file }: { file: SettingsFile }) {
  const presets = useAgentPresets(true, browserFetch);
  const [error, setError] = useState<string | null>(null);
  const agents = AUTO_COMPACT_AGENTS.flatMap(
    (id) => presets?.filter((preset) => preset.id === id && preset.available) ?? [],
  );
  if (presets && agents.length === 0) return null;
  const write = (key: string, value: number | null) =>
    void writeSetting(key, value, browserFetch).then(
      () => setError(null),
      (reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "Med could not save the setting."),
    );
  return (
    <SettingsSection
      title="Agents"
      note="Where each agent compacts its context, in the sessions that Med starts."
    >
      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          {error}
        </p>
      )}
      {agents.map((agent) => {
        const at = autoCompactOf(file.settings, agent.id);
        const choices = [
          { value: "default", label: "Default" },
          ...[...new Set([...AUTO_COMPACT_CHOICES, ...(at ? [at] : [])])]
            .toSorted((a, b) => a - b)
            .map((value) => ({ value: String(value), label: tokenCount(value) })),
        ];
        return (
          <SettingsRow key={agent.id} label={agent.name} note={TAKES[agent.id]}>
            <Select
              label={`${agent.name} autocompact`}
              value={at ? String(at) : "default"}
              choices={choices}
              onChange={(value) =>
                write(autoCompactKey(agent.id), value === "default" ? null : Number(value))
              }
            />
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}

const styles = stylex.create({
  error: { margin: 0, marginBottom: 12, color: tokens.red, fontSize: 13, lineHeight: 1.5 },
});
