import * as stylex from "@stylexjs/stylex";
import { parseBlocks } from "@/v2/behaviors/markdown";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { Button } from "@/v2/primitives/controls";
import { usePeleDiagram } from "@/v2/primitives/use-pele-diagram";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

/** Renders a live Mermaid diagram via Pele, which takes the `--pele-*` colours of its theme scope. */
export function MermaidDiagram({ source, caption }: { source: string; caption?: string }) {
  const { hostRef, error } = usePeleDiagram(source);
  const [copied, setCopied] = useExpiringState<true>(1200);

  return (
    <div data-slot="mermaid-diagram" {...stylex.props(styles.diagram)}>
      <div {...stylex.props(styles.diagramHeader)}>
        <span>{caption ?? "Mermaid diagram"}</span>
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
      {error && <pre {...stylex.props(text.mono, styles.pre, styles.diagramSource)}>{source}</pre>}
      <div
        ref={hostRef}
        {...stylex.props(styles.diagramHost, error ? styles.diagramHostHidden : null)}
      />
    </div>
  );
}

/** Renders inline bold, code, and Obsidian `[[wikilinks]]`. */
function renderInline(text: string, onWikiLink?: (target: string) => void) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={index} {...stylex.props(styles.code)}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("[[") && part.endsWith("]]")) {
      const raw = part.slice(2, -2);
      const [target, alias] = raw.split("|");
      return (
        <button
          key={index}
          type="button"
          onClick={() => onWikiLink?.(target!)}
          {...stylex.props(styles.wikiLink)}
        >
          <V2Icon name="note" size={11} xstyle={styles.wikiLinkIcon} />
          {alias ?? target}
        </button>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

/**
 * Unified Markdown render surface for threads, guided reviews, PR descriptions, and Obsidian notes.
 * `size` is the type of the place: `note` (13.5px) for notes, reviews and pull
 * requests, `thread` (14.5px) for a thread's messages.
 */
export function MarkdownSurface({
  markdown,
  size = "note",
  onWikiLink,
}: {
  markdown: string;
  size?: "note" | "thread";
  onWikiLink?: (target: string) => void;
}) {
  const blocks = parseBlocks(markdown);
  return (
    <div
      data-slot="markdown-surface"
      {...stylex.props(styles.prose, size === "thread" && styles.proseThread)}
    >
      {blocks.map((block, index) => {
        if (block.kind === "heading") {
          if (block.level === 1)
            return (
              <h1 key={index} {...stylex.props(styles.heading, styles.heading1)}>
                {renderInline(block.text, onWikiLink)}
              </h1>
            );
          if (block.level === 2)
            return (
              <h2 key={index} {...stylex.props(styles.heading, styles.heading2)}>
                {renderInline(block.text, onWikiLink)}
              </h2>
            );
          return (
            <h3 key={index} {...stylex.props(styles.heading, styles.heading3)}>
              {renderInline(block.text, onWikiLink)}
            </h3>
          );
        }
        if (block.kind === "quote") {
          return (
            <blockquote key={index} {...stylex.props(styles.quote)}>
              {renderInline(block.text, onWikiLink)}
            </blockquote>
          );
        }
        if (block.kind === "list") {
          return (
            <ul key={index} {...stylex.props(styles.list)}>
              {block.items.map((item, idx) => (
                <li key={idx} {...stylex.props(styles.listItem)}>
                  {renderInline(item, onWikiLink)}
                </li>
              ))}
            </ul>
          );
        }
        if (block.kind === "mermaid") {
          return <MermaidDiagram key={index} source={block.source} />;
        }
        if (block.kind === "code") {
          return (
            <div key={index} {...stylex.props(styles.codeBlock)}>
              <div {...stylex.props(text.mono, styles.codeLang)}>{block.lang}</div>
              <pre {...stylex.props(text.mono, styles.pre, styles.codeSource)}>{block.code}</pre>
            </div>
          );
        }
        return (
          <p key={index} {...stylex.props(styles.paragraph)}>
            {renderInline(block.text, onWikiLink)}
          </p>
        );
      })}
    </div>
  );
}

const styles = stylex.create({
  // The rhythm of prose: every block below takes its type from here.
  prose: {
    fontSize: 13.5,
    lineHeight: 1.65,
    color: tokens.text,
  },
  // A thread's messages: classic Med's reading size. A long path wraps in the column.
  proseThread: { fontSize: 14.5, lineHeight: 1.6, overflowWrap: "anywhere" },
  paragraph: {
    marginTop: 0,
    marginInline: 0,
    marginBottom: { default: 10, ":last-child": 0 },
  },
  heading: {
    marginTop: { default: 16, ":first-child": 0 },
    marginInline: 0,
    marginBottom: 8,
    fontWeight: 600,
    letterSpacing: "-0.02em",
    lineHeight: 1.3,
  },
  heading1: { fontSize: 17 },
  heading2: { fontSize: 14.5 },
  heading3: { fontSize: 13.5 },
  // Inline code in a paragraph, a heading, a list item, or a quote.
  // It follows the size of its prose: 0.867em is 12.6px in a thread.
  code: {
    fontFamily: font.mono,
    fontSize: "0.867em",
    paddingBlock: "0.1em",
    paddingInline: "0.3em",
    borderRadius: radius.xs,
    backgroundColor: `color-mix(in srgb, ${tokens.text} 6%, transparent)`,
    color: tokens.text,
  },
  list: {
    marginTop: 6,
    marginInline: 0,
    marginBottom: 10,
    paddingLeft: 20,
  },
  listItem: { marginBlock: 3, marginInline: 0 },
  quote: {
    marginBlock: 10,
    marginInline: 0,
    paddingBlock: 4,
    paddingInline: 12,
    borderLeftWidth: 2,
    borderLeftStyle: "solid",
    borderLeftColor: tokens.lineStrong,
    color: tokens.muted,
  },
  // Every `pre` in prose is a code surface with a hairline ring. The role
  // style after it sets the margin, padding, and type.
  pre: {
    borderRadius: radius.md,
    backgroundColor: tokens.codeBg,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    overflowX: "auto",
  },

  codeBlock: {
    marginBlock: 10,
    marginInline: 0,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.codeBg,
    overflow: "hidden",
  },
  codeLang: {
    paddingBlock: 4,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 11,
    color: tokens.faint,
  },
  codeSource: {
    marginBlock: 0,
    marginInline: 0,
    paddingBlock: 10,
    paddingInline: 12,
    fontSize: 12,
    lineHeight: 1.55,
    overflowX: "auto",
    color: tokens.text,
  },

  wikiLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    paddingBlock: 0,
    paddingInline: 4,
    marginBlock: 0,
    marginInline: 1,
    borderRadius: 4,
    borderWidth: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.lineStrong,
    backgroundColor: tokens.fill,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: "0.93em",
    fontWeight: 480,
    cursor: "pointer",
  },
  wikiLinkIcon: { color: tokens.muted },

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
    alignItems: "center",
    justifyContent: "space-between",
    paddingBlock: 5,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    fontSize: 11,
    color: tokens.muted,
  },
  diagramCopy: { height: 20, paddingBlock: 0, paddingInline: 6, fontSize: 11 },
  // The source in place of a diagram that could not be drawn.
  diagramSource: {
    marginBlock: 0,
    marginInline: 0,
    padding: 12,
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
