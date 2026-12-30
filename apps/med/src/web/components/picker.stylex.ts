import * as stylex from "@stylexjs/stylex";

// A second row for actions keeps the query usable with a touch keyboard.
export const pickerLayout = stylex.create({
  narrow: {
    top: "max(8px, calc(var(--med-titlebar-height, 0px) + 4px))",
    width: "calc(100vw - 16px)",
    maxHeight: "calc(100dvh - max(8px, calc(var(--med-titlebar-height, 0px) + 4px)) - 8px)",
  },
  narrowBand: {
    flexDirection: "column",
    height: "auto",
    alignItems: "stretch",
    gap: 0,
    paddingInline: 12,
  },
  query: { display: "flex", alignItems: "center", gap: 12, flex: "1", minWidth: 0, height: "100%" },
  narrowQuery: { flex: "none", height: 48, gap: 8 },
  touchField: { fontSize: 16 },
  close: { width: 40, height: 40, flexShrink: 0 },
  actions: { display: "flex", alignItems: "center", gap: 12, minWidth: 0, maxWidth: "55%" },
  narrowActions: { maxWidth: "100%", gap: 8, justifyContent: "space-between", marginBottom: 8 },
  touchSegment: { minHeight: 32 },
});
