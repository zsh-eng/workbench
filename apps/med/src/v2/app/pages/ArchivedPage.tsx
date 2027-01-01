import { LoadingText } from "@/v2/primitives/LoadingText";
import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import type { Thread } from "@/shared/threads";
import { useArchived } from "@/v2/app/use-archived";
import { V2Icon } from "@/v2/theme/icons";
import { Button, IconButton } from "@/v2/primitives/controls";
import { Page, PageHeading } from "@/v2/primitives/Page";
import { text } from "@/v2/theme/shared";
import { radius, tokens } from "@/v2/theme/tokens.stylex";
import { useDocumentTitle } from "@/web/data/document-title";

export function ArchivedPage({
  threads,
  onOpenThread,
}: {
  threads: readonly Thread[];
  onOpenThread: (id: string) => void;
}) {
  useDocumentTitle("Archived");
  const { items, busy, error, act } = useArchived(threads, onOpenThread);
  const [query, setQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!items) return [];
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.repoName.toLowerCase().includes(q) ||
        (item.branch ?? "").toLowerCase().includes(q),
    );
  }, [items, query]);

  return (
    <Page label="Archived">
      <PageHeading
        title="Archived"
        count={items ? `${items.length} ${items.length === 1 ? "thread" : "threads"}` : undefined}
        lead="Restore a thread to continue where you left off."
      />
      {error && (
        <p role="alert" {...stylex.props(styles.archivedConfirmDelete)}>
          {error}
        </p>
      )}
      <div {...stylex.props(styles.filter)}>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter archived…"
          aria-label="Filter archived threads"
          {...stylex.props(styles.filterInput)}
        />
      </div>

      <div>
        {!items ? (
          !error && (
            <div role="status" {...stylex.props(styles.empty)}>
              <LoadingText>Loading threads…</LoadingText>
            </div>
          )
        ) : filtered.length === 0 ? (
          <div {...stylex.props(styles.empty)}>
            {items.length === 0 ? "No archived threads." : "No matching archived threads."}
          </div>
        ) : (
          filtered.map((item) => (
            <div key={item.id} data-slot="v2-archived-row" {...stylex.props(styles.archived)}>
              <div {...stylex.props(styles.archivedText)}>
                <div {...stylex.props(styles.archivedTitle, text.truncate)}>{item.title}</div>
                <div {...stylex.props(styles.archivedSource, text.truncate)}>
                  {item.repoName}
                  {item.branch ? ` · ${item.branch}` : ""}
                </div>
              </div>
              <Button
                disabled={busy}
                variant="ghost"
                xstyle={styles.archivedAction}
                onClick={() => act(item, "restore")}
              >
                Restore
              </Button>
              {confirmDeleteId === item.id ? (
                <Button
                  disabled={busy}
                  variant="ghost"
                  xstyle={[styles.archivedAction, styles.archivedConfirmDelete]}
                  onClick={() => {
                    setConfirmDeleteId(null);
                    void act(item, "delete");
                  }}
                  onBlur={() => setConfirmDeleteId(null)}
                >
                  Delete?
                </Button>
              ) : (
                <IconButton
                  disabled={busy}
                  aria-label={`Delete ${item.title}`}
                  xstyle={styles.archivedDelete}
                  onClick={() => setConfirmDeleteId(item.id)}
                >
                  <V2Icon name="x" size={11} />
                </IconButton>
              )}
            </div>
          ))
        )}
      </div>
    </Page>
  );
}

const styles = stylex.create({
  empty: { color: tokens.muted, paddingBlock: 12 },
  filter: { marginTop: 24, marginBottom: 12 },
  filterInput: {
    width: "100%",
    height: 34,
    paddingBlock: 0,
    paddingInline: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontSize: 12.5,
    fontFamily: "inherit",
    outlineColor: tokens.accentLine,
  },
  archived: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 12,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  archivedText: { flex: "1", minWidth: 0 },
  archivedTitle: { fontSize: 13, lineHeight: 1.35, color: tokens.text },
  archivedSource: { marginTop: 2, fontSize: 12, lineHeight: 1.35, color: tokens.muted },
  archivedAction: { height: 24, paddingInline: 7, fontSize: 12 },
  archivedConfirmDelete: { color: tokens.red },
  archivedDelete: { width: 22, height: 22, color: tokens.faint },
});
