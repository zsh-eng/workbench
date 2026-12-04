import { useEffect, useMemo, useRef, useState } from "react";
import type { DashboardSpec, PaletteCommandItem, PalettePlugin } from "../behaviors/connectors";
import { V2Icon } from "../theme/icons";

/** Provider-agnostic Dashboard panel: creator supplies external loaders & caching. */
export function DashboardPanel({ spec }: { spec: DashboardSpec }) {
  return (
    <div data-slot="dashboard-panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div
        style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}
      >
        <div>
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{spec.title}</div>
          {spec.description && (
            <div style={{ fontSize: 11.5, color: "var(--v2-muted)" }}>{spec.description}</div>
          )}
        </div>
        <span
          style={{ fontSize: 11, color: "var(--v2-faint)", whiteSpace: "nowrap", flexShrink: 0 }}
        >
          Updated {spec.updatedAt}
        </span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {spec.panels.map((panel) => (
          <div
            key={panel.id}
            style={{
              gridColumn: panel.width === "full" ? "1 / -1" : undefined,
              padding: "10px 12px",
              borderRadius: "var(--v2-radius-md)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-canvas)",
            }}
          >
            <div style={{ fontSize: 11.5, color: "var(--v2-muted)", marginBottom: 6 }}>
              {panel.title}
            </div>
            {panel.data.kind === "stat" && (
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span
                  className="v2-num"
                  style={{ fontSize: 20, fontWeight: 650, letterSpacing: "-0.02em" }}
                >
                  {panel.data.value}
                </span>
                {panel.data.delta && (
                  <span
                    className="v2-mono"
                    style={{
                      fontSize: 11,
                      color:
                        panel.data.tone === "good"
                          ? "var(--v2-green)"
                          : panel.data.tone === "warn"
                            ? "var(--v2-warning)"
                            : "var(--v2-muted)",
                    }}
                  >
                    {panel.data.delta}
                  </span>
                )}
              </div>
            )}
            {panel.data.kind === "series" && (
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-end",
                  gap: 4,
                  height: 54,
                  paddingTop: 6,
                }}
              >
                {(() => {
                  const max = Math.max(...panel.data.points.map((p) => p.y), 1);
                  return panel.data.points.map((point) => (
                    <div
                      key={point.x}
                      title={`${point.x}: ${point.y}${panel.data.kind === "series" && panel.data.unit ? ` ${panel.data.unit}` : ""}`}
                      style={{
                        flex: 1,
                        height: `${Math.max(12, Math.round((point.y / max) * 100))}%`,
                        borderRadius: "3px 3px 0 0",
                        background: "var(--v2-accent)",
                        opacity: 0.8,
                      }}
                    />
                  ));
                })()}
              </div>
            )}
            {panel.data.kind === "table" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 11.5 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      panel.data.columns.length === 3
                        ? "minmax(0, 0.85fr) minmax(0, 1.6fr) auto"
                        : `repeat(${panel.data.columns.length}, minmax(0, 1fr))`,
                    gap: 10,
                    color: "var(--v2-faint)",
                    fontWeight: 550,
                  }}
                >
                  {panel.data.columns.map((col, idx, cols) => (
                    <span
                      key={col}
                      style={{
                        textAlign: cols.length === 3 && idx === 2 ? "right" : "left",
                      }}
                    >
                      {col}
                    </span>
                  ))}
                </div>
                {panel.data.rows.map((row, idx) => (
                  <div
                    key={idx}
                    className="v2-mono"
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        row.length === 3
                          ? "minmax(0, 0.85fr) minmax(0, 1.6fr) auto"
                          : `repeat(${row.length}, minmax(0, 1fr))`,
                      gap: 10,
                      paddingTop: 5,
                      borderTop: "1px solid var(--v2-line)",
                    }}
                  >
                    {row.map((cell, ci) => (
                      <span
                        key={ci}
                        style={{
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          textAlign: row.length === 3 && ci === 2 ? "right" : "left",
                          color: ci === 0 ? "var(--v2-text)" : "var(--v2-muted)",
                        }}
                      >
                        {cell}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Extensible Plugin Command Palette (built-in commands + custom plugins + Obsidian notes). */
export function PaletteOverlay({
  plugins,
  initialPluginId,
  onClose,
}: {
  plugins: readonly PalettePlugin[];
  initialPluginId?: string;
  onClose: () => void;
}) {
  const [activePluginId, setActivePluginId] = useState(initialPluginId ?? plugins[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [activePluginId]);

  const plugin = plugins.find((p) => p.id === activePluginId) ?? plugins[0];
  const items: readonly PaletteCommandItem[] = useMemo(
    () => (plugin ? plugin.items(query) : []),
    [plugin, query],
  );

  const execute = (item: PaletteCommandItem | undefined) => {
    if (!item) return;
    item.run();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label="Command palette"
      data-slot="palette-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 50,
        background: "rgb(0 0 0 / 0.28)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: 52,
      }}
    >
      <div
        style={{
          width: "min(540px, calc(100% - 32px))",
          borderRadius: "var(--v2-radius-lg)",
          background: "var(--v2-raised)",
          boxShadow: "var(--v2-shadow-pop)",
          overflow: "hidden",
        }}
      >
        {/* Plugin switcher pills */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: "8px 10px 6px",
            borderBottom: "1px solid var(--v2-line)",
            background: "var(--v2-panel)",
          }}
        >
          {plugins.map((entry) => {
            const active = entry.id === plugin?.id;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  setActivePluginId(entry.id);
                  setHighlight(0);
                }}
                className="v2-btn v2-btn-ghost"
                style={{
                  background: active ? "var(--v2-fill-strong)" : "transparent",
                  color: active ? "var(--v2-text)" : "var(--v2-muted)",
                  cursor: "pointer",
                  height: 24,
                  padding: "0 9px",
                  fontSize: 12,
                }}
              >
                {entry.title}
              </button>
            );
          })}
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--v2-faint)" }}>
            Esc to close
          </span>
        </div>

        {/* Search box */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 12px",
            borderBottom: "1px solid var(--v2-line)",
          }}
        >
          <V2Icon name="search" size={14} style={{ color: "var(--v2-faint)" }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              else if (event.key === "ArrowDown" && items.length) {
                event.preventDefault();
                setHighlight((h) => (h + 1) % items.length);
              } else if (event.key === "ArrowUp" && items.length) {
                event.preventDefault();
                setHighlight((h) => (h - 1 + items.length) % items.length);
              } else if (event.key === "Enter") {
                event.preventDefault();
                execute(items[highlight] ?? items[0]);
              }
            }}
            placeholder={plugin?.placeholder ?? "Search…"}
            style={{
              flex: 1,
              border: 0,
              background: "transparent",
              color: "var(--v2-text)",
              fontSize: 13.5,
              outline: "none",
            }}
          />
        </div>

        {/* Result list */}
        <div
          style={{
            maxHeight: 280,
            overflowY: "auto",
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {items.length === 0 ? (
            <div
              style={{ padding: 14, fontSize: 12.5, color: "var(--v2-faint)", textAlign: "center" }}
            >
              No matching items in {plugin?.title}.
            </div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => execute(item)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  padding: "7px 10px",
                  borderRadius: "var(--v2-radius-sm)",
                  border: 0,
                  background: idx === highlight ? "var(--v2-selected)" : "transparent",
                  color: "var(--v2-text)",
                  fontSize: 12.5,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <V2Icon
                  name={
                    item.kind === "note"
                      ? "note"
                      : item.kind === "pr"
                        ? "pr"
                        : item.kind === "thread"
                          ? "thread"
                          : "command"
                  }
                  size={13}
                  style={{ color: "var(--v2-muted)" }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{item.title}</div>
                  {item.subtitle && (
                    <div style={{ fontSize: 11, color: "var(--v2-faint)" }}>{item.subtitle}</div>
                  )}
                </div>
                {item.badge && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 500,
                      color: "var(--v2-faint)",
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
