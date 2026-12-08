import * as stylex from "@stylexjs/stylex";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { Button } from "@/v2/primitives/controls";
import { usePeleDiagram } from "@/v2/primitives/use-pele-diagram";
import { text } from "@/v2/theme/shared";
import { radius, tokens } from "@/v2/theme/tokens.stylex";

/** Renders a live Mermaid diagram via Pele, which takes the `--pele-*` colours of its theme scope. */
export function MermaidDiagram({ source, caption }: { source: string; caption?: string }) {
  const { hostRef, error } = usePeleDiagram(source);
  const [copied, setCopied] = useExpiringState<true>(1200);

  return (
    <div data-slot="mermaid-diagram" data-md-skip {...stylex.props(styles.diagram)}>
      <div {...stylex.props(styles.diagramHeader)}>
        <span {...stylex.props(styles.diagramCaption)}>
          <span>{caption ?? "Mermaid diagram"}</span>
          {error && (
            <span role="status" {...stylex.props(styles.diagramErrorStatus)}>
              Check syntax
            </span>
          )}
        </span>
        <Button
          variant="ghost"
          xstyle={styles.diagramCopy}
          onClick={() => {
            if (!navigator.clipboard) return;
            void navigator.clipboard
              .writeText(source)
              .then(() => setCopied(true))
              .catch(() => {});
          }}
        >
          {copied ? "Copied" : "Copy source"}
        </Button>
      </div>
      {error && <pre {...stylex.props(text.mono, styles.diagramSource)}>{source}</pre>}
      <div
        ref={hostRef}
        {...stylex.props(styles.diagramHost, error ? styles.diagramHostHidden : null)}
      />
    </div>
  );
}

const styles = stylex.create({
  diagram: {
    marginBlock: 10,
    marginInline: 0,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.panel,
    overflow: "hidden",
  },
  diagramHeader: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingBlock: 5,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 11,
    color: tokens.muted,
  },
  diagramCaption: {
    display: "inline-flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  diagramErrorStatus: {
    color: tokens.warning,
  },
  diagramCopy: { height: 20, paddingBlock: 0, paddingInline: 6, fontSize: 11 },
  // The source in place of a diagram that could not be drawn.
  diagramSource: {
    marginBlock: 0,
    marginInline: 0,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: tokens.codeBg,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    fontSize: 11.5,
    color: tokens.muted,
    overflowX: "auto",
  },
  // Pele mounts the diagram here.
  diagramHost: {
    paddingBlock: 12,
    paddingInline: 14,
    display: "flex",
    justifyContent: "center",
    overflowX: "auto",
    minHeight: 72,
  },
  diagramHostHidden: { display: "none" },
});
