import * as stylex from "@stylexjs/stylex";
import type { SidebarItem } from "@/v2/behaviors/sidebar-list";
import { tooltip } from "@/v2/primitives/Tooltip";
import claude from "@/web/markdown/site-icons/claude.png";
// The glyph from Med's openai.svg and https://antigravity.google/favicon.svg,
// both without their surrounding browser tile.
import codex from "./chatgpt.svg";
import agy from "./antigravity.svg";

export const desktopLogos = { chatgpt: codex, claude, antigravity: agy } as const;

const writers = {
  claude: [claude, "Claude Code"],
  codex: [codex, "Codex"],
  agy: [agy, "Antigravity"],
} as const;
export function ExternalWriter({ agent }: { agent: NonNullable<SidebarItem["externalWriter"]> }) {
  const [src, name] = writers[agent];
  const label = `${name} · Open outside Med`;
  return (
    <img
      data-slot="external-writer"
      draggable={false}
      alt={label}
      {...tooltip(label)}
      src={src}
      width={15}
      height={15}
      {...stylex.props(styles.logo)}
    />
  );
}
const styles = stylex.create({ logo: { flexShrink: 0, marginRight: -3 } });
