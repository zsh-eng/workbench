import { memo } from "react";
import type { MarkdownBlock } from "@/v2/behaviors/markdown";
import { renderNodes } from "@/v2/primitives/markdown/nodes";

interface BlockProps {
  block: MarkdownBlock;
  idPrefix: string;
  wikiLinks: boolean;
  fileLinks: boolean;
  pullDescription?: string;
  vaultDocument: string | undefined;
  /** The block is a row of a page (`DocumentView`). */
  page?: boolean;
  wideTables?: boolean;
  /** The open thread, when its words are in this block. */
  activeComment?: string;
}

/**
 * One block of a document. It is drawn again only when what it shows changes:
 * a block that keeps its signature keeps its elements, also when the text
 * above it grows, as in a reply that streams.
 */
export const Block = memo(
  function Block({
    block,
    idPrefix,
    wikiLinks,
    fileLinks,
    vaultDocument,
    pullDescription,
    page,
    wideTables,
    activeComment,
  }: BlockProps) {
    return renderNodes([block.node], {
      idPrefix,
      wikiLinks,
      fileLinks,
      vaultDocument,
      pullDescription,
      listDepth: 0,
      page,
      tableSource: block.tableSource,
      wideTables,
      activeComment,
    })[0];
  },
  (before, after) =>
    before.block.signature === after.block.signature &&
    before.idPrefix === after.idPrefix &&
    before.wikiLinks === after.wikiLinks &&
    before.fileLinks === after.fileLinks &&
    before.vaultDocument === after.vaultDocument &&
    before.pullDescription === after.pullDescription &&
    before.page === after.page &&
    before.wideTables === after.wideTables &&
    before.block.tableSource === after.block.tableSource &&
    before.activeComment === after.activeComment,
);

/**
 * What a click in a document opens: a link says it in a `data-md-*`
 * attribute, so a block holds no callback of its surface. Returns true when
 * the click was on a link.
 */
export function openLink(
  event: { target: EventTarget; preventDefault: () => void },
  open: { wiki?: (target: string) => void; file?: (href: string) => void },
): boolean {
  if (!(event.target instanceof Element)) return false;
  const link = event.target.closest<HTMLElement>("[data-md-wiki],[data-md-anchor],[data-md-file]");
  if (!link) return false;
  const { mdWiki, mdAnchor, mdFile } = link.dataset;
  if (mdWiki !== undefined) open.wiki?.(mdWiki);
  else {
    event.preventDefault();
    if (mdAnchor !== undefined)
      document.getElementById(mdAnchor)?.scrollIntoView({ block: "start" });
    else if (mdFile !== undefined) open.file?.(mdFile);
  }
  return true;
}
