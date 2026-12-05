import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { ElementsTab } from "@/v2/design/ElementsTab";
import { FlowsTab } from "@/v2/design/FlowsTab";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { ThemeScope } from "@/v2/theme/ThemeScope";
import type { MedThemeMode } from "@/v2/theme/tokens";
import { font, tokens } from "@/v2/theme/tokens.stylex";

type DesignTab = "elements" | "flows";
type ThemeStage = MedThemeMode | "split";

const TABS = [
  { id: "elements", label: "Elements" },
  { id: "flows", label: "Core Flows" },
] as const;

const STAGES = [
  { id: "dark", label: "Dark", icon: "moon" },
  { id: "light", label: "Light", icon: "sun" },
  { id: "split", label: "Split", icon: "split" },
] as const;

export default function DesignPage() {
  const [tab, setTab] = useState<DesignTab>("elements");
  const [stage, setStage] = useState<ThemeStage>("dark");
  const [resetKey, setResetKey] = useState(0);

  const outerTheme: MedThemeMode = stage === "light" ? "light" : "dark";

  return (
    <ThemeScope theme={outerTheme} xstyle={[styles.page, tab === "elements" && styles.pageBento]}>
      <header {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.headerStart)}>
          <a href="/sources" {...stylex.props(styles.back)}>
            ← Med
          </a>
          <span {...stylex.props(styles.title)}>Design</span>

          <div
            role="tablist"
            aria-label="Design workbench views"
            {...stylex.props(styles.segments)}
          >
            {TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(item.id);
                    if (item.id === "flows" && stage === "split") setStage("dark");
                  }}
                  {...stylex.props(styles.segment, active && styles.segmentActive)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div {...stylex.props(styles.headerEnd)}>
          <div role="group" aria-label="Theme preview" {...stylex.props(styles.segments)}>
            {/* Split shows both themes side by side; only Elements has room for it. */}
            {STAGES.filter((option) => option.id !== "split" || tab === "elements").map(
              (option) => {
                const active = stage === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setStage(option.id)}
                    {...stylex.props(
                      styles.segment,
                      styles.segmentIcon,
                      active && styles.segmentActive,
                    )}
                  >
                    <V2Icon name={option.icon} size={12} />
                    {option.label}
                  </button>
                );
              },
            )}
          </div>

          <IconButton
            onClick={() => setResetKey((key) => key + 1)}
            title="Reset interactive fixture state"
            aria-label="Reset interactive fixture state"
          >
            <V2Icon name="refresh" size={13} />
          </IconButton>
        </div>
      </header>

      <div key={resetKey} {...stylex.props(styles.body)}>
        {tab === "flows" ? (
          <FlowsTab />
        ) : stage === "split" ? (
          <div {...stylex.props(styles.split)}>
            <ThemeScope theme="light" xstyle={[styles.half, styles.halfStart]}>
              <ElementsTab theme="light" />
            </ThemeScope>
            <ThemeScope theme="dark" xstyle={styles.half}>
              <ElementsTab theme="dark" />
            </ThemeScope>
          </div>
        ) : (
          <ElementsTab theme={outerTheme} />
        )}
      </div>
    </ThemeScope>
  );
}

const styles = stylex.create({
  page: {
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
  },
  pageBento: { backgroundColor: tokens.bentoBg },
  header: {
    position: "sticky",
    top: 0,
    zIndex: 40,
    height: 46,
    paddingBlock: 0,
    paddingInline: 20,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    backgroundColor: `color-mix(in srgb, ${tokens.panel} 92%, transparent)`,
    backdropFilter: "blur(12px)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  headerStart: { display: "flex", alignItems: "center", gap: 14 },
  headerEnd: { display: "flex", alignItems: "center", gap: 6 },
  back: {
    fontSize: 12.5,
    color: tokens.muted,
    textDecoration: "none",
    fontWeight: 480,
  },
  title: { fontWeight: 600, fontSize: 13.5, letterSpacing: "-0.015em" },
  segments: {
    display: "inline-flex",
    padding: 2,
    borderRadius: 8,
    backgroundColor: tokens.fill,
    gap: 2,
  },
  segment: {
    height: 24,
    paddingBlock: 0,
    paddingInline: 10,
    borderWidth: 0,
    borderRadius: 6,
    backgroundColor: "transparent",
    color: tokens.muted,
    fontFamily: font.ui,
    fontSize: 12,
    fontWeight: 480,
    cursor: "pointer",
  },
  segmentIcon: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    paddingInline: 9,
  },
  segmentActive: {
    backgroundColor: tokens.menu,
    color: tokens.text,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.14)",
    fontWeight: 550,
  },
  body: { flex: "1" },
  split: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" },
  half: { minWidth: 0, overflowX: "hidden" },
  halfStart: {
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: tokens.line,
  },
});
