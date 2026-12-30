import * as stylex from "@stylexjs/stylex";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { Mounted } from "pele/lazy";
import {
  mountDiagram,
  mountDiagramSync,
  preloadDiagrams,
  redrawDiagram,
  turnDiagram,
  turnDrawn,
  type Turn,
} from "../markdown/diagrams";
import type { MarkdownBlock } from "../markdown/model";
import { tokens } from "../theme.stylex";
import { useTheme } from "../themes";
import {
  CopyNoteText,
  DiagramCopyMenu,
  diagramCopies,
  copyDiagramSource,
  pointItems,
  useCopyNote,
} from "./DiagramCopy";
import { Icon } from "./Icon";
import { PointMenu, type PointMenuState } from "./PointMenu";
import { HOLD_PLACE } from "./session/thread-follow";
import { preloadable } from "./preloadable";
import { tooltip } from "./ToolButton";

/** The diagrams the reader turned, by their source, so one stays turned when
 * its thread or file shows again. */
const turns = new Map<string, Turn>();

// Loaded once a diagram draws, so Full screen opens in the click's frame:
// React.lazy would suspend on the first open and hold the dialog back 300 ms.
const DiagramDialog = preloadable(async () => ({
  default: (await import("./DiagramDialog")).DiagramDialog,
}));

/** A standalone fence inside another Markdown layout, without page gutters. */
export function MermaidDiagram({
  source,
  streaming,
  appearance,
}: {
  source: string;
  streaming: boolean;
  appearance: "light" | "dark";
}) {
  return (
    <div className="med-md-prose med-md-figure" data-slot="mermaid-diagram" data-md-skip>
      <DiagramBlock
        block={{ diagram: source, diagramStreaming: streaming }}
        streaming={streaming}
        appearance={appearance}
      />
    </div>
  );
}

/** A Mermaid block from the Markdown worker. It draws when it nears the
 * viewport and shows its source until then, or when the diagram cannot draw.
 * Copy, Turn and Full screen, at its corner, show while the pointer or the
 * focus is on it; right-click offers the same copies. Turn draws it top to
 * bottom for left to right, and back, where its kind has a direction.
 * Previews and briefs share it; the styles are in MarkdownPreview.css. */
export function DiagramBlock({
  block,
  streaming,
  appearance,
}: {
  appearance?: "light" | "dark";
  block: Pick<MarkdownBlock, "diagram" | "diagramStreaming"> &
    Partial<Pick<MarkdownBlock, "start" | "end">>;
  /** `true` while a parent reply is streaming in, `false` once settled/static
   * (so truncated historical replies do not pulse forever), or `undefined` in
   * live-editable previews where an unclosed fence indicates an in-flight edit. */
  streaming?: boolean;
}) {
  const expand = useRef<HTMLButtonElement>(null);
  const host = useRef<HTMLPreElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted>(undefined);
  const lastDrawn = useRef<{ source: string; turn: Turn | undefined } | null>(null);
  const unclosed = !!block.diagramStreaming && streaming !== false;
  const [state, setState] = useState<"loading" | "streaming" | "drawn" | "failed">(() =>
    unclosed ? "streaming" : "loading",
  );
  // Full screen, with the size that the page drew the diagram at.
  const [large, setLarge] = useState<{ natural?: { width: number; height: number } } | null>(null);
  const [menu, setMenu] = useState<PointMenuState | null>(null);
  const [note, say] = useCopyNote();
  const theme = useTheme().active.id;
  const [turn, setTurn] = useState<Turn | undefined>(() => turns.get(block.diagram!));
  // For the effects below, which draw again only for an edit.
  const turnNow = useRef(turn);
  useLayoutEffect(() => {
    turnNow.current = turn;
  }, [turn]);
  const written = block.diagram!;
  const turnable = useMemo(() => turnDiagram(written) !== undefined, [written]);
  // What the copies give: the diagram as it shows.
  const source = (turn === "turned" && turnDiagram(written)) || written;
  const figure = useCallback(() => target.current, []);
  useLayoutEffect(() => {
    // While a Mermaid fence is still open (streaming or mid-edit), warm Pele
    // and the detected diagram renderer in the background without flashing a
    // syntax error; keep any already-drawn SVG undisturbed until it closes.
    if (unclosed) {
      preloadDiagrams(`\`\`\`mermaid\n${block.diagram!}\n\`\`\``);
      if (!mounted.current) setState("streaming");
      return;
    }
    // An edit draws again in place, turned as the reader left it. After a
    // mistake Pele keeps the last drawing, dimmed, above a line that names
    // it, so the text does not jump. Skip redraw when only `streaming` settled.
    if (turnNow.current) turns.set(block.diagram!, turnNow.current);
    if (mounted.current) {
      if (
        lastDrawn.current?.source === block.diagram! &&
        lastDrawn.current?.turn === turnNow.current
      ) {
        return;
      }
      lastDrawn.current = { source: block.diagram!, turn: turnNow.current };
      return redrawDiagram(mounted.current, block.diagram!, { turn: turnNow.current });
    }
    let cancelled = false;
    let started = false;
    const onFail = () => {
      if (cancelled) return;
      setState(streaming ? "streaming" : "failed");
    };
    const draw = () => {
      if (started || cancelled || !target.current) return;
      started = true;
      try {
        const sync = mountDiagramSync(target.current, block.diagram!, { turn: turnNow.current });
        if (sync) {
          mounted.current = sync;
          lastDrawn.current = { source: block.diagram!, turn: turnNow.current };
          setState("drawn");
          DiagramDialog.preload();
          return;
        }
      } catch {
        onFail();
        return;
      }
      mountDiagram(target.current, block.diagram!, { turn: turnNow.current }).then((diagram) => {
        if (cancelled) return diagram.destroy();
        mounted.current = diagram;
        lastDrawn.current = { source: block.diagram!, turn: turnNow.current };
        // Before the next paint, so the diagram settles cleanly without a gap.
        flushSync(() => setState("drawn"));
        DiagramDialog.preload();
      }, onFail);
    };
    const el = host.current!;
    const rect = el.getBoundingClientRect();
    const nearViewport = rect.bottom >= -300 && rect.top <= (window.innerHeight || 900) + 300;
    if (nearViewport || typeof IntersectionObserver === "undefined") {
      draw();
      return () => {
        cancelled = true;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        draw();
      },
      { rootMargin: "300px" },
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [block.diagram, unclosed, streaming]);
  useEffect(
    () => () => {
      mounted.current?.destroy();
      mounted.current = undefined;
    },
    [],
  );
  // A theme can change the font, which sizes the labels; colors follow by CSS.
  useEffect(() => mounted.current?.refresh(), [theme, appearance]);
  // Right-click on the drawing opens the copies; on its source, the
  // browser's menu. The listener is the element's own, so it runs before a
  // page's listener above it (MarkdownPreview), which leaves a handled event.
  useEffect(() => {
    const pre = host.current;
    if (state !== "drawn" || !pre) return;
    const open = (event: MouseEvent) => {
      if (!target.current?.contains(event.target as Node)) return;
      event.preventDefault();
      setMenu({
        x: event.clientX,
        y: event.clientY,
        label: "Diagram actions",
        items: pointItems(diagramCopies(figure, source, say)),
      });
    };
    pre.addEventListener("contextmenu", open);
    return () => pre.removeEventListener("contextmenu", open);
  }, [state, figure, source, say]);
  return (
    <div className="med-md-block" data-block-line={block.start} data-block-end={block.end}>
      <pre
        ref={host}
        data-mermaid="true"
        data-language="mermaid"
        data-rendered={state === "drawn" ? "true" : undefined}
        data-diagram-loading={state === "loading" ? "true" : undefined}
        data-diagram-streaming={state === "streaming" ? "true" : undefined}
        data-diagram-error={state === "failed" ? "true" : undefined}
      >
        <div
          ref={target}
          className="med-md-diagram"
          role={state === "drawn" ? "img" : undefined}
          aria-label={state === "drawn" ? "Mermaid diagram" : undefined}
        />
        {state === "streaming" && (
          <div className="med-md-diagram-stream" data-passage-ui="">
            <div className="med-md-diagram-stream-head">
              <span className="med-md-diagram-stream-lang">Mermaid</span>
              <span className="med-md-diagram-stream-status" role="status" aria-live="polite">
                <span className="med-md-diagram-stream-dot" aria-hidden="true" />
                Drawing diagram
              </span>
            </div>
            {written.trim() ? (
              <div className="med-md-diagram-stream-body">
                <code className="med-md-diagram-stream-code">{written}</code>
              </div>
            ) : null}
          </div>
        )}
        {state === "failed" && (
          <div className="med-md-diagram-error">
            <div className="med-md-diagram-error-head" data-passage-ui="">
              <span className="med-md-diagram-error-lang">Mermaid</span>
              <span className="med-md-diagram-error-status" role="status">
                Check syntax
              </span>
              <button
                type="button"
                aria-label="Copy source"
                {...tooltip("Copy source")}
                {...stylex.props(styles.tool)}
                onClick={() => void copyDiagramSource(written, say)}
              >
                <Icon name="copy" size={14} />
              </button>
              <CopyNoteText note={note} />
            </div>
            <div className="med-md-diagram-error-body">
              <code>{block.diagram}</code>
            </div>
          </div>
        )}
        {state === "drawn" && (
          // Not prose: a brief's passages skip the buttons and the note.
          <div
            className="med-md-diagram-tools"
            data-noted={note ? "" : undefined}
            data-passage-ui=""
          >
            <CopyNoteText note={note} />
            <DiagramCopyMenu
              figure={figure}
              source={source}
              say={say}
              copied={!!note && !note.failed}
              trigger={styles.tool}
            />
            {turnable && (
              <button
                type="button"
                aria-label="Turn the diagram"
                {...tooltip("Turn: top to bottom or left to right")}
                {...stylex.props(styles.tool)}
                onClick={() => {
                  if (!mounted.current) return;
                  // In a thread, the diagram stays where the reader turned it.
                  host.current?.dispatchEvent(new Event(HOLD_PLACE, { bubbles: true }));
                  const next = turnDrawn(mounted.current, written, { turn });
                  lastDrawn.current = { source: written, turn: next };
                  turns.set(written, next);
                  setTurn(next);
                }}
              >
                <Icon name="turn" size={14} />
              </button>
            )}
            <button
              type="button"
              ref={expand}
              aria-label="Show the diagram full screen"
              {...tooltip("Full screen")}
              {...stylex.props(styles.tool)}
              onClick={() => {
                const drawn = mounted.current?.result;
                setLarge({ natural: drawn && { width: drawn.width, height: drawn.height } });
              }}
            >
              <Icon name="focus" size={14} />
            </button>
          </div>
        )}
      </pre>
      {/* Only while open: a thread can hold many diagrams. */}
      {menu && <PointMenu menu={menu} onClose={() => setMenu(null)} />}
      {large && (
        <Suspense fallback={null}>
          <DiagramDialog
            source={written}
            turn={turn}
            natural={large.natural}
            onClose={() => {
              setLarge(null);
              expand.current?.focus({ preventScroll: true });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

const surface = "var(--med-md-surface, var(--med-panel))";
const styles = stylex.create({
  // A square on the diagram's surface, so it reads over the drawing's edge.
  tool: {
    display: "grid",
    placeItems: "center",
    width: 30,
    height: 30,
    padding: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: `color-mix(in srgb, ${tokens.text} 20%, ${surface})`,
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: {
      default: surface,
      ":hover": `color-mix(in srgb, ${tokens.text} 7%, ${surface})`,
    },
    color: tokens.text,
    cursor: "pointer",
    outlineColor: tokens.accent,
    outlineOffset: -2,
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
  },
});
