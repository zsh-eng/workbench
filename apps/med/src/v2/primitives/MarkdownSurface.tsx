import * as stylex from "@stylexjs/stylex";
import { memo, useId, useMemo, type MouseEvent } from "react";
import { parseMarkdown, type MarkdownBlock, type MarkdownKind } from "@/v2/behaviors/markdown";
import { renderNodes } from "@/v2/primitives/markdown/nodes";
import { tokens } from "@/v2/theme/tokens.stylex";

interface BlockProps {
  block: MarkdownBlock;
  idPrefix: string;
  wikiLinks: boolean;
  fileLinks: boolean;
  vaultDocument: string | undefined;
}

/**
 * One block of a document. It is drawn again only when what it shows changes:
 * a block that keeps its signature keeps its elements, also when the text
 * above it grows, as in a reply that streams.
 */
const Block = memo(
  function Block({ block, idPrefix, wikiLinks, fileLinks, vaultDocument }: BlockProps) {
    return renderNodes([block.node], {
      idPrefix,
      wikiLinks,
      fileLinks,
      vaultDocument,
      listDepth: 0,
    })[0];
  },
  (before, after) =>
    before.block.signature === after.block.signature &&
    before.idPrefix === after.idPrefix &&
    before.wikiLinks === after.wikiLinks &&
    before.fileLinks === after.fileLinks &&
    before.vaultDocument === after.vaultDocument,
);

/**
 * The one Markdown surface: a thread's messages, a review's prose, a pull
 * request's description, and a note. It draws GitHub's Markdown as classic
 * Med does (Pierre Words): tables, task lists, nested and numbered lists,
 * links, images, footnotes, folds, math, and Mermaid diagrams.
 *
 * `size` is the type of the place: `note` (13.5px) for notes, reviews and
 * pull requests, `thread` (14.5px) for a thread's messages. `kind` is where
 * the text is from (`behaviors/markdown.ts`).
 */
export function MarkdownSurface({
  markdown,
  size = "note",
  kind = "document",
  vaultDocument,
  onWikiLink,
  onFileLink,
}: {
  markdown: string;
  size?: "note" | "thread";
  kind?: MarkdownKind;
  /** The note whose images the vault serves. */
  vaultDocument?: string;
  /** Opens a `[[wiki link]]`. With it, wiki links are links. */
  onWikiLink?: (target: string) => void;
  /** Opens a relative link. Without it, a relative link is text. */
  onFileLink?: (href: string) => void;
}) {
  const idPrefix = useId();
  const wikiLinks = Boolean(onWikiLink);
  const parsed = useMemo(
    () => parseMarkdown(markdown, { kind, wikiLinks }),
    [markdown, kind, wikiLinks],
  );
  // One handler for every link: a block does not hold its surface's callbacks.
  const open = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLElement>(
      "[data-md-wiki],[data-md-anchor],[data-md-file]",
    );
    if (!link) return;
    const { mdWiki, mdAnchor, mdFile } = link.dataset;
    if (mdWiki !== undefined) onWikiLink?.(mdWiki);
    else {
      event.preventDefault();
      if (mdAnchor !== undefined)
        document.getElementById(mdAnchor)?.scrollIntoView({ block: "start" });
      else if (mdFile !== undefined) onFileLink?.(mdFile);
    }
  };
  return (
    // The links inside are the controls; the surface only hears their clicks.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      data-slot="markdown-surface"
      onClick={open}
      {...stylex.props(styles.prose, size === "thread" && styles.proseThread)}
    >
      {parsed.blocks.map((block) => (
        <Block
          key={block.key}
          block={block}
          idPrefix={idPrefix}
          wikiLinks={wikiLinks}
          fileLinks={Boolean(onFileLink)}
          vaultDocument={vaultDocument}
        />
      ))}
    </div>
  );
}

const styles = stylex.create({
  // The rhythm of prose: every block takes its type from here.
  prose: {
    fontSize: 13.5,
    lineHeight: 1.65,
    color: tokens.text,
  },
  // A thread's messages: classic Med's reading size. A long path wraps in the column.
  proseThread: { fontSize: 14.5, lineHeight: 1.6, overflowWrap: "anywhere" },
});
