// Values to compare, one bar a row with its label inside, as Plausible lists
// them: the row the chart is about takes the accent. Initial load renders at
// full width immediately; subsequent data updates ease smoothly by transform.
import { Dialog } from "@base-ui/react/dialog";
import * as stylex from "@stylexjs/stylex";
import { useContext, useRef, useState } from "react";
import { tokens, ui } from "../../theme.stylex";
import { CopyNoteText, copyFailure, useCopyNote } from "../DiagramCopy";
import { Icon } from "../Icon";
import { ActionMenu } from "../Controls";
import { tooltip } from "../ToolButton";
import { OnBoard, usePanelViewShortcut } from "./chart-board";
import { formatValue, type Bar } from "./chart-model";

export function BarList({
  title,
  subtitle,
  unit,
  bars,
  source,
  large = false,
  onClose,
}: {
  title: string;
  subtitle?: string;
  unit?: string;
  bars: readonly Bar[];
  source?: string;
  large?: boolean;
  onClose?(): void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [note, say] = useCopyNote();
  const max = Math.max(0, ...bars.map(({ value }) => value));
  const base = bars.find(({ highlight }) => highlight);
  const board = useContext(OnBoard) && !large;
  usePanelViewShortcut(frame, board, fullScreen, setFullScreen);
  const csv = ["label,value", ...bars.map(({ label, value }) => `${label},${value}`)].join("\n");
  return (
    <div
      ref={frame}
      data-bar-list=""
      {...stylex.props(
        styles.frame,
        board && styles.frameBoard,
        large && styles.frameLarge,
        stylex.defaultMarker(),
      )}
    >
      <div {...stylex.props(styles.head)}>
        <h3 {...stylex.props(styles.title)}>{title}</h3>
        {board && (
          <button
            type="button"
            aria-label="Show the panel full screen"
            {...tooltip("Full screen", "V")}
            onClick={() => setFullScreen(true)}
            {...stylex.props(ui.button, ui.iconButton, styles.tool, styles.more)}
          >
            <Icon name="focus" size={14} />
          </button>
        )}
        {large && onClose && (
          <button
            type="button"
            aria-label="Close"
            {...tooltip("Close", "V")}
            onClick={onClose}
            {...stylex.props(ui.button, ui.iconButton, styles.tool)}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      {subtitle && <p {...stylex.props(styles.subtitle)}>{subtitle}</p>}
      <ol {...stylex.props(styles.list)} onPointerLeave={() => setHover(null)}>
        {bars.map((bar, index) => {
          const delta = base && bar !== base ? (bar.value - base.value) / base.value : null;
          return (
            <li
              key={bar.label}
              onPointerEnter={() => setHover(index)}
              {...stylex.props(styles.row)}
            >
              <span
                aria-hidden="true"
                {...stylex.props(
                  styles.bar,
                  bar.highlight && styles.barOn,
                  styles.grow(max > 0 ? Math.max(0, bar.value) / max : 0),
                )}
              />
              <span {...stylex.props(styles.label, bar.highlight && styles.labelOn)}>
                {bar.label}
              </span>
              <span
                {...stylex.props(
                  styles.delta,
                  hover === index && delta !== null && styles.deltaShown,
                )}
              >
                {delta !== null &&
                  `${delta >= 0 ? "+" : "−"}${Math.abs(delta * 100).toFixed(0)}% vs ${base!.label}`}
              </span>
              <span {...stylex.props(styles.value, bar.highlight && styles.labelOn)}>
                {formatValue(bar.value, unit)}
              </span>
            </li>
          );
        })}
      </ol>
      <footer {...stylex.props(styles.footer)}>
        <span>{source ?? "From the agent"}</span>
        <span {...stylex.props(styles.spacer)} />
        <span {...stylex.props(styles.noteSpot)}>
          <CopyNoteText note={note} />
        </span>
        <ActionMenu
          label="Chart options"
          sections={[
            [
              {
                label: "Copy as CSV",
                letter: "c",
                onClick: () =>
                  void navigator.clipboard.writeText(csv).then(
                    () => say("CSV copied"),
                    (cause: unknown) => say(copyFailure(cause), true),
                  ),
              },
            ],
          ]}
          trigger={[ui.button, ui.iconButton, styles.tool, styles.more]}
          layer={large ? "dialog" : undefined}
        >
          <Icon name="more" size={15} />
        </ActionMenu>
      </footer>
      {fullScreen && (
        <Dialog.Root open onOpenChange={(open) => !open && setFullScreen(false)}>
          <Dialog.Portal>
            <Dialog.Backdrop {...stylex.props(ui.scrim, styles.backdrop)} />
            <Dialog.Popup {...stylex.props(styles.popup)}>
              <Dialog.Title {...stylex.props(styles.hiddenTitle)}>{title}</Dialog.Title>
              <BarList
                title={title}
                {...(subtitle ? { subtitle } : {})}
                {...(unit ? { unit } : {})}
                bars={bars}
                {...(source ? { source } : {})}
                large
                onClose={() => setFullScreen(false)}
              />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}

const surface = `var(--med-md-surface, color-mix(in srgb, ${tokens.text} 4%, ${tokens.canvas}))`;

const styles = stylex.create({
  // Its options show while the pointer or the focus is on the chart.
  more: {
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover")]: 1,
      [stylex.when.ancestor(":focus-within")]: 1,
      ":is([data-popup-open])": 1,
      "@media (hover: none)": 1,
    },
    transitionProperty: "opacity",
    transitionDuration: "120ms",
  },
  frame: {
    display: "flex",
    flexDirection: "column",
    paddingTop: 20,
    paddingInline: 20,
    paddingBottom: 12,
    borderRadius: `calc(12px * ${tokens.round})`,
    backgroundColor: surface,
    color: tokens.text,
    fontFamily: tokens.ui,
    // Its own type, also inside a Markdown page's prose.
    fontSize: 13,
    lineHeight: "normal",
    overflowWrap: "normal",
  },
  // On a dashboard: a hairline on the page, as tall as its row, no fill.
  frameBoard: {
    height: "100%",
    boxSizing: "border-box",
    paddingTop: 14,
    paddingInline: 16,
    paddingBottom: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    borderRadius: `calc(8px * ${tokens.round})`,
    backgroundColor: "transparent",
  },
  frameLarge: {
    flex: "1",
    minHeight: 0,
    height: "100%",
    boxSizing: "border-box",
    paddingTop: 20,
    paddingInline: 24,
    paddingBottom: 16,
    borderRadius: 0,
    backgroundColor: tokens.canvas,
    overflowY: "auto",
  },
  head: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  title: {
    margin: 0,
    fontSize: 13.5,
    fontWeight: 600,
    lineHeight: 1.35,
    letterSpacing: "-0.005em",
  },
  subtitle: { margin: 0, marginTop: 3, fontSize: 12, color: tokens.muted },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    margin: 0,
    marginTop: 14,
    padding: 0,
    listStyle: "none",
  },
  row: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: 12,
    height: 30,
    paddingRight: 2,
    fontSize: 12.5,
  },
  bar: {
    position: "absolute",
    insetBlock: 0,
    left: 0,
    width: "calc(100% - 132px)",
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: tokens.fillStrong,
    transformOrigin: "left center",
    transitionProperty: "transform",
    transitionDuration: { default: "320ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    transitionTimingFunction: tokens.easeOut,
  },
  barOn: { backgroundColor: `color-mix(in srgb, ${tokens.accent} 26%, transparent)` },
  label: {
    position: "relative",
    flex: "1",
    minWidth: 0,
    paddingLeft: 10,
    color: tokens.muted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  labelOn: { color: tokens.text, fontWeight: 500 },
  delta: {
    position: "relative",
    color: tokens.faint,
    fontSize: 11.5,
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: "120ms",
    whiteSpace: "nowrap",
  },
  deltaShown: { opacity: 1 },
  value: {
    position: "relative",
    width: 64,
    textAlign: "right",
    color: tokens.muted,
    fontFamily: tokens.code,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
  },
  footer: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: 8,
    minHeight: 30,
    marginTop: 10,
    color: tokens.faint,
    fontSize: 11.5,
  },
  spacer: { flex: "1" },
  grow: (scale: number) => ({
    transform: `scaleX(${scale})`,
  }),
  noteSpot: { position: "absolute", right: 34, top: "50%", transform: "translateY(-50%)" },
  tool: { minHeight: 26, height: 26, color: tokens.faint },
  backdrop: { zIndex: 110 },
  popup: {
    position: "fixed",
    inset: 24,
    zIndex: 111,
    display: "flex",
    flexDirection: "column",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    borderRadius: `calc(10px * ${tokens.round})`,
    backgroundColor: tokens.canvas,
    boxShadow: tokens.shadow,
    outline: "none",
    overflow: "hidden",
  },
  hiddenTitle: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
  },
});
