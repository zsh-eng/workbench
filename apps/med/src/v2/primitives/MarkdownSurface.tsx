import * as stylex from "@stylexjs/stylex";
import { useId, useMemo, type MouseEvent } from "react";
import { parseMarkdown, type MarkdownKind } from "@/v2/behaviors/markdown";
import { Block, openLink } from "@/v2/primitives/markdown/Block";
import { tokens } from "@/v2/theme/tokens.stylex";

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
  streaming,
  wideTables,
  vaultDocument,
  pullDescription,
  onWikiLink,
  onFileLink,
}: {
  markdown: string;
  size?: "note" | "thread";
  kind?: MarkdownKind;
  streaming?: boolean;
  /** Only a top-level answer has the margins of the thread to use. */
  wideTables?: boolean;
  /** The note whose images the vault serves. */
  vaultDocument?: string;
  /** The saved review whose PR description may contain private GitHub images. */
  pullDescription?: string;
  /** Opens a `[[wiki link]]`. With it, wiki links are links. */
  onWikiLink?: (target: string) => void;
  /** Opens a relative link. Without it, a relative link is text. */
  onFileLink?: (href: string) => void;
}) {
  const idPrefix = useId();
  const wikiLinks = Boolean(onWikiLink);
  const parsed = useMemo(
    () => parseMarkdown(markdown, { kind, wikiLinks, streaming }),
    [markdown, kind, wikiLinks, streaming],
  );
  // One handler for every link: a block does not hold its surface's callbacks.
  const open = (event: MouseEvent<HTMLDivElement>) => {
    openLink(event, { wiki: onWikiLink, file: onFileLink });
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
          wideTables={wideTables}
          idPrefix={idPrefix}
          wikiLinks={wikiLinks}
          fileLinks={Boolean(onFileLink)}
          vaultDocument={vaultDocument}
          pullDescription={pullDescription}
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
