import type { Annotation } from "../annotations";
import { groupHighlights } from "../groupHighlights";
import type { Sample } from "./Study";
import { useState } from "react";
import { SharePassage, type Sharing } from "../SharePassage";
import notebook from "../artwork/notebook.webp?inline";
import { surrounding } from "../passageImage";
import { ArrowUpRight, ChevronDown, Share } from "lucide-react";

export function ShelfHighlights({
  groups,
  closed,
  collapse,
  searching,
  read,
  open,
}: {
  closed: Set<string>;
  collapse: (urls: Set<string>) => void;
  groups: ReturnType<typeof groupHighlights<Sample>>;
  searching: boolean;
  read: (id: string) => Promise<string>;
  open: (id: string, passage?: string) => void;
}) {
  const [sharing, setSharing] = useState<Sharing>();
  if (!groups.length)
    return (
      <div className="shelf-empty">
        {searching ? (
          <p>No matching highlights or notes.</p>
        ) : (
          <div className="notebook-intro">
            <img src={notebook} width="120" height="80" alt="" />
            <p>
              Select text in an article to highlight a passage or add a note.
            </p>
          </div>
        )}
      </div>
    );
  return (
    <div className="shelf-highlights">
      {sharing && (
        <SharePassage source={sharing} close={() => setSharing(undefined)} />
      )}
      {groups.map(({ article, url, items }) => {
        const source = URL.canParse(url) ? new URL(url) : null;
        const site = source?.hostname.replace(/^www\./, "") || url;
        const folded = !searching && items.length > 1 && closed.has(url);
        return (
          <section key={url} data-folded={folded || undefined}>
            <div className="notebook-source">
              <h3>
                {article ? (
                  <button onClick={() => open(article.id)}>
                    {article.title}
                  </button>
                ) : source && ["https:", "http:"].includes(source.protocol) ? (
                  <a href={url} target="_blank" rel="noreferrer">
                    {site} <ArrowUpRight size={14} />
                  </a>
                ) : (
                  site
                )}
              </h3>
              {article && <small>{site}</small>}
              {!searching && items.length > 1 && (
                <button
                  className="fold-passages"
                  aria-label={folded ? "Show passages" : "Hide passages"}
                  aria-expanded={!folded}
                  onClick={() => {
                    const next = new Set(closed);
                    if (folded) next.delete(url);
                    else next.add(url);
                    collapse(next);
                  }}
                >
                  {items.length}
                  <ChevronDown size={14} />
                </button>
              )}
            </div>
            <div className="notebook-pages" inert={folded}>
              <ol>
                {items.map((item) => (
                  <li key={item.id}>
                    <div className="notebook-words">
                      {article ? (
                        <button
                          onClick={() =>
                            open(
                              article.id,
                              item.quote ? item.id : "note:" + item.id,
                            )
                          }
                        >
                          <Excerpt item={item} />
                        </button>
                      ) : (
                        <Excerpt item={item} />
                      )}
                    </div>
                    {item.quote && (
                      <button
                        aria-label="Share passage"
                        className="share-mark"
                        onClick={() => {
                          const quote = item.quote!;
                          setSharing({
                            exact: quote.exact,
                            context: article
                              ? async () =>
                                  surrounding(await read(article.id), quote)
                              : undefined,
                          });
                        }}
                      >
                        <Share size={16} />
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </section>
        );
      })}
    </div>
  );
}
function Excerpt({ item }: { item: Annotation }) {
  return (
    <>
      {item.quote && (
        <span
          className="shelf-quote"
          data-colour={
            item.isHighlighted ? (item.colour ?? "yellow") : undefined
          }
        >
          {item.quote.exact}
        </span>
      )}
      {!item.quote && item.note && (
        <span className="shelf-note">Article note</span>
      )}
      {item.note && <span className="shelf-note">{item.note}</span>}
    </>
  );
}
