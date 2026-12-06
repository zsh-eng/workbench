/**
 * Each agent keeps its colour wherever the Usage page shows it: classic Med's
 * colours, checked for both themes. `light-dark()` follows the theme scope's
 * `color-scheme`.
 */
const COLORS: Readonly<Record<string, string>> = {
  claude: "light-dark(#eb6834, #d95926)",
  codex: "light-dark(#2a78d6, #3987e5)",
  agy: "light-dark(#1baf7a, #199e70)",
  pi: "light-dark(#6250d6, #9085e9)",
};

/** Any other ACP agent that Med ran. */
const OTHER = "light-dark(#e87ba4, #d55181)";

export const agentColor = (agent: string) => COLORS[agent] ?? OTHER;
