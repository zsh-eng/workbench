import { useState } from "react";
import { V2Icon } from "../theme/icons";
import type { MedThemeMode } from "../theme/tokens";
import "../theme/v2.css";
import { ElementsTab } from "./ElementsTab";
import { FlowsTab } from "./FlowsTab";

type DesignTab = "elements" | "flows";
type ThemeStage = MedThemeMode | "split";

export default function DesignPage() {
  const [tab, setTab] = useState<DesignTab>("elements");
  const [stage, setStage] = useState<ThemeStage>("light");
  const [resetKey, setResetKey] = useState(0);

  const outerTheme: MedThemeMode = stage === "dark" ? "dark" : "light";

  return (
    <div
      className="v2-scope"
      data-med-theme={outerTheme}
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        background: "var(--v2-canvas)",
        color: "var(--v2-text)",
      }}
    >
      {/* Sticky workbench bar */}
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 40,
          height: 48,
          padding: "0 20px",
          borderBottom: "1px solid var(--v2-line)",
          background: "var(--v2-panel)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <a
            href="/sources"
            style={{
              fontSize: 12.5,
              color: "var(--v2-muted)",
              textDecoration: "none",
              fontWeight: 500,
            }}
          >
            ← Med
          </a>
          <span style={{ fontWeight: 650, fontSize: 14, letterSpacing: "-0.015em" }}>Design</span>

          {/* Two top-level tabs: Elements | Flows */}
          <div
            role="tablist"
            aria-label="Design workbench views"
            style={{
              display: "inline-flex",
              padding: 3,
              borderRadius: "var(--v2-radius-sm)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-canvas)",
              gap: 2,
            }}
          >
            {(
              [
                { id: "elements", label: "Elements" },
                { id: "flows", label: "Core Flows" },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(item.id);
                    if (item.id === "flows" && stage === "split") setStage("light");
                  }}
                  style={{
                    height: 24,
                    padding: "0 10px",
                    border: 0,
                    borderRadius: 4,
                    background: active ? "var(--v2-text)" : "transparent",
                    color: active ? "var(--v2-canvas)" : "var(--v2-muted)",
                    fontSize: 12,
                    fontWeight: 550,
                    cursor: "pointer",
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Theme switcher: Light | Dark | Side-by-side Split + Reset */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div
            role="group"
            aria-label="Theme preview"
            style={{
              display: "inline-flex",
              padding: 3,
              borderRadius: "var(--v2-radius-sm)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-canvas)",
              gap: 2,
            }}
          >
            {(
              [
                { id: "light", label: "Light", icon: "sun" },
                { id: "dark", label: "Dark", icon: "moon" },
                ...(tab === "elements"
                  ? [{ id: "split" as const, label: "Split", icon: "split" as const }]
                  : []),
              ] as const
            ).map((opt) => {
              const active = stage === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStage(opt.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    height: 24,
                    padding: "0 8px",
                    border: 0,
                    borderRadius: 4,
                    background: active ? "var(--v2-selected)" : "transparent",
                    color: active ? "var(--v2-text)" : "var(--v2-muted)",
                    fontSize: 12,
                    fontWeight: active ? 600 : 500,
                    cursor: "pointer",
                  }}
                >
                  <V2Icon name={opt.icon} size={12} />
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="v2-btn"
            onClick={() => setResetKey((k) => k + 1)}
            title="Reset interactive fixture state"
          >
            <V2Icon name="refresh" size={12} />
            Reset
          </button>
        </div>
      </header>

      {/* Main workbench body */}
      <div key={resetKey} style={{ flex: 1 }}>
        {tab === "elements" ? (
          stage === "split" ? (
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
              <div
                className="v2-scope"
                data-med-theme="light"
                style={{
                  borderRight: "1px solid var(--v2-line)",
                  minWidth: 0,
                  overflowX: "hidden",
                }}
              >
                <ElementsTab theme="light" />
              </div>
              <div
                className="v2-scope"
                data-med-theme="dark"
                style={{ minWidth: 0, overflowX: "hidden" }}
              >
                <ElementsTab theme="dark" />
              </div>
            </div>
          ) : (
            <ElementsTab theme={stage === "dark" ? "dark" : "light"} />
          )
        ) : (
          <FlowsTab />
        )}
      </div>
    </div>
  );
}
