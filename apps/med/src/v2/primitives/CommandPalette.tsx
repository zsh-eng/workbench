import { useRemoteRows } from "@/v2/effects/use-palette-rows";
import { Keycaps } from "@/v2/primitives/Keycaps";
import { spokenKeys, primaryKey } from "@/v2/theme/keys";
import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import { Fragment, useCallback, useId, useMemo, useRef, useState } from "react";
import { searchPalette, type MatchRange, type PalettePlugin } from "@/v2/behaviors/palette";
import { focusWhileMounted, scrollIntoViewOnMount } from "@/v2/effects/focus";
import { FileIcon, V2Icon, type V2IconName } from "@/v2/theme/icons";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

export type CommandPalettePlugin = PalettePlugin<V2IconName>;

/**
 * The keyboard palette, as in classic Med: the search band, one hairline,
 * then the list. Its placeholder names it. The first plugin is the root
 * list; a row that `opens` another plugin shows that list in place, and
 * Backspace in an empty query goes back.
 *
 * The pointer moves the keyboard's selection, so a row has no hover tint.
 */
export function CommandPalette({
  plugins,
  initialPluginId,
  onScopeChange,
  onBack,
  onClose,
}: {
  plugins: readonly CommandPalettePlugin[];
  /** A scope to open on, such as the notes list. */
  initialPluginId?: string;
  onScopeChange?: (pluginId: string | undefined) => void;
  /** Return true to consume Backspace inside a multi-step scope instead of leaving it. */
  onBack?: () => boolean;
  onClose: () => void;
}) {
  const root = plugins[0];
  const restore = useRef<(() => void) | undefined>(undefined);
  const focusSearch = useCallback((node: HTMLInputElement | null) => {
    const giveBack = focusWhileMounted(node);
    restore.current = giveBack;
    return giveBack;
  }, []);
  const [scopeId, setScopeId] = useState(initialPluginId);
  const [query, setQuery] = useState("");
  const [active, select] = useState<{ index: number; key?: string }>({ index: 0 });
  const id = useId();

  const plugin = plugins.find((entry) => entry.id === scopeId) ?? root;
  const remote = useRemoteRows(plugin, query);
  const inScope = plugin !== root;
  const searching = Boolean(query.trim());
  const items = useMemo(() => {
    if (!plugin) return [];
    const base = plugin.items();
    return searching && plugin.matches ? [...base, ...plugin.matches()] : base;
  }, [plugin, searching]);
  const results = useMemo(
    () =>
      plugin?.load
        ? searchPalette(remote.answerForQuery?.rows ?? [], "")
        : searchPalette(items, query),
    [items, query, plugin, remote.answerForQuery],
  );
  const rows = results.rows;
  // Keep a navigated result selected when older or indexed matches arrive.
  const pinned = active.key ? rows.findIndex((row) => row.item.id === active.key) : -1;
  // A pinned row can fall beyond the 50-result limit. Enter must not
  // accidentally adopt its replacement at the same index.
  const safeActive = active.key ? pinned : Math.min(active.index, Math.max(0, rows.length - 1));
  function setActive(index: number) {
    const key = plugin?.load ? rows[index]?.item.id : undefined;
    if (active.index !== index || active.key !== key) select({ index, key });
  }

  // A new query or list starts at its top.
  const showFirst = () => {
    select({ index: 0 });
    document.getElementById(`${id}-results`)?.scrollTo({ top: 0 });
  };

  const openScope = (next: string | undefined, keepQuery = false) => {
    remote.reset();
    setScopeId(next);
    onScopeChange?.(next);
    if (!keepQuery) setQuery("");
    showFirst();
  };

  const run = (index: number) => {
    const item = rows[index]?.item;
    if (!item || item.reference) return;
    if (item.opens) {
      openScope(item.opens);
      return;
    }
    if (item.keepOpen) {
      item.run?.();
      setQuery("");
      showFirst();
      return;
    }
    // Close first: a command may move focus, or open the palette again.
    // Capture the real opener for commands that cover it (for example New).
    // A React state change alone leaves the input focused until commit.
    restore.current?.();
    onClose();
    item.run?.();
  };

  // While more rows wait below the visible ones, the list's foot fades out.
  const [more, setMore] = useState(false);
  const fade = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const update = () => setMore(node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    update();
    const resize = new ResizeObserver(update);
    resize.observe(node);
    const changes = new MutationObserver(update);
    changes.observe(node, { childList: true, subtree: true });
    node.addEventListener("scroll", update, { passive: true });
    return () => {
      resize.disconnect();
      changes.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <div
      role="presentation"
      data-slot="palette-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          onClose();
        }
        // The query keeps the focus: every key of the palette is handled there.
        else if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
      {...stylex.props(styles.scrim)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={plugin?.title ?? "Commands"}
        aria-describedby={`${id}-help`}
        {...stylex.props(
          styles.palette,
          !!plugin?.load && !remote.answerForQuery && styles.pending(remote.lastCount),
        )}
      >
        <p id={`${id}-help`} {...stylex.props(styles.srOnly)}>
          {plugin?.scopeSwitch &&
            `${plugin.scopeSwitch.label}. Tab to ${plugin.scopeSwitch.hint.toLowerCase()}. `}
          {inScope
            ? "Use arrows to select. Enter opens an available command. Backspace in an empty query goes back."
            : "Use arrows to select, Enter to run a command, or Tab to open a list."}
        </p>
        <div {...stylex.props(styles.band)}>
          <V2Icon name="search" size={16} />
          {/* Focus goes to the query, and back to where it was when the palette closes. */}
          <input
            ref={focusSearch}
            type="text"
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              if (event.target.value !== query) remote.reset();
              setQuery(event.target.value);
              showFirst();
            }}
            onKeyDown={(event) => {
              // The window's shortcuts do not run under the open palette.
              event.stopPropagation();
              if (composing(event.nativeEvent) || event.defaultPrevented) return;
              if (
                primaryKey(event) &&
                !event.shiftKey &&
                !event.altKey &&
                event.key.toLowerCase() === "k"
              ) {
                event.preventDefault();
                onClose();
              } else if (!query && (event.key === "Home" || event.key === "End")) {
                event.preventDefault();
                setActive(event.key === "Home" ? 0 : Math.max(0, rows.length - 1));
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive(Math.min(safeActive + 1, Math.max(0, rows.length - 1)));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive(Math.max(0, safeActive - 1));
              } else if (event.key === "Tab") {
                // Focus stays in the palette; on a scope row, Tab opens it.
                event.preventDefault();
                const opens = rows[safeActive]?.item.opens;
                if (plugin?.scopeSwitch) {
                  if (!event.repeat) openScope(plugin.scopeSwitch.next, true);
                } else if (opens && !event.shiftKey) openScope(opens);
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (!event.repeat) run(safeActive);
              } else if (event.key === "Backspace" && !query && inScope) {
                event.preventDefault();
                // A held Backspace that cleared the query does not also leave the scope.
                if (!event.repeat) {
                  if (onBack?.()) {
                    showFirst();
                  } else {
                    openScope(undefined);
                  }
                }
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
            placeholder={plugin?.placeholder ?? "Search…"}
            aria-label={plugin?.title ?? "Search"}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-results`}
            aria-activedescendant={
              rows.length && safeActive >= 0 ? `${id}-opt-${safeActive}` : undefined
            }
            {...stylex.props(styles.field)}
          />
          {plugin?.scopeSwitch && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={plugin.scopeSwitch.hint}
              title={plugin.scopeSwitch.hint + " (Tab)"}
              onClick={() => openScope(plugin.scopeSwitch!.next, true)}
              {...stylex.props(styles.scopeSwitch)}
            >
              {plugin.scopeSwitch.label}
              <Keycaps chord="Tab" />
            </button>
          )}
        </div>
        <div
          id={`${id}-results`}
          ref={fade}
          role="listbox"
          tabIndex={-1}
          aria-label={plugin?.title ?? "Results"}
          hidden={!rows.length}
          {...stylex.props(styles.list, more && styles.listMore)}
        >
          {results.sections.map((section, sectionIndex) => {
            const start = rows.indexOf(section.rows[0]);
            const options = section.rows.map(({ item, ranges }, offset) => {
              const index = start + offset;
              const selected = index === safeActive;
              return (
                <button
                  type="button"
                  tabIndex={-1}
                  id={`${id}-opt-${index}`}
                  key={item.id}
                  // The selected row stays in view while the arrow keys move it.
                  ref={selected ? scrollIntoViewOnMount : undefined}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={item.reference}
                  aria-describedby={item.shortcut ? `${id}-keys-${index}` : undefined}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(index)}
                  {...stylex.props(
                    styles.row,
                    !!item.detail && styles.detailedRow,
                    selected && styles.rowOn,
                  )}
                >
                  {item.shortcut && (
                    <span hidden id={`${id}-keys-${index}`}>
                      {spokenKeys(item.shortcut)}
                      {item.alternate && " or " + spokenKeys(item.alternate)}
                    </span>
                  )}
                  <span {...stylex.props(styles.rowIcon, selected && styles.rowIconOn)}>
                    {!item.reference &&
                      (item.logo ? (
                        <img
                          data-slot="session-origin"
                          src={item.logo}
                          alt=""
                          width={18}
                          height={18}
                          draggable={false}
                        />
                      ) : item.filePath ? (
                        <FileIcon path={item.filePath} size={16} />
                      ) : (
                        <V2Icon name={item.icon ?? "command"} size={16} />
                      ))}
                  </span>
                  <span {...stylex.props(styles.rowText)}>
                    <Matched text={item.title} ranges={ranges} />
                    {item.detail && <span {...stylex.props(styles.detail)}>{item.detail}</span>}
                  </span>
                  {selected && item.opens && !item.shortcut ? (
                    <span aria-hidden="true" {...stylex.props(styles.action)}>
                      Open
                      <Keycaps chord="Tab" active />
                    </span>
                  ) : (
                    <>
                      {item.aside && <span {...stylex.props(styles.aside)}>{item.aside}</span>}
                      {item.shortcut && (
                        <span aria-hidden="true" {...stylex.props(styles.action)}>
                          <Keycaps chord={item.shortcut} active={selected} />
                          {item.alternate && (
                            <>
                              or
                              <Keycaps chord={item.alternate} active={selected} />
                            </>
                          )}
                        </span>
                      )}
                    </>
                  )}
                </button>
              );
            });
            if (!section.group) return <Fragment key={sectionIndex}>{options}</Fragment>;
            const labelId = `${id}-group-${sectionIndex}`;
            return (
              <div
                key={sectionIndex}
                role="group"
                aria-labelledby={labelId}
                {...stylex.props(styles.group)}
              >
                <div id={labelId} {...stylex.props(styles.section)}>
                  {section.group}
                </div>
                {options}
              </div>
            );
          })}
        </div>
        {/* Always present, so that a screen reader hears its text change. */}
        <p role="status" {...stylex.props(rows.length ? styles.srOnly : styles.empty)}>
          {rows.length
            ? ""
            : plugin?.load && !remote.answerForQuery?.rows
              ? (remote.answerForQuery?.status ?? "")
              : query.trim()
                ? `No ${plugin?.noun ?? "rows"} match “${query.trim()}”`
                : `No ${plugin?.noun ?? "rows"}`}
        </p>
        {results.total > rows.length && (
          <p {...stylex.props(styles.capped)}>
            {plugin?.load ? (
              "Showing the latest 50 matches. Type to narrow the list."
            ) : (
              <>
                The first {rows.length} of {results.total.toLocaleString()}. Type to narrow the
                list.
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

/** A title with the typed match in bold. */
function Matched({ text, ranges }: { text: string; ranges?: readonly MatchRange[] }) {
  if (!ranges?.length) return text;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <b key={start} {...stylex.props(styles.match)}>
        {text.slice(start, end)}
      </b>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

// Classic Med's palette at Codex's 1.4 rounding. The glass, the section
// labels, and each row's icon share one left edge, 18px in; all text starts
// 46px in.
const listInset = "6px";
const styles = stylex.create({
  // The page dims behind the palette, from its own canvas.
  scrim: {
    position: "absolute",
    inset: 0,
    zIndex: 110,
    backgroundColor: `color-mix(in srgb, ${tokens.canvas} 55%, transparent)`,
  },
  palette: {
    position: "absolute",
    top: "max(12%, calc(max(32px, var(--med-titlebar-height)) + 8px))",
    left: 0,
    right: 0,
    marginInline: "auto",
    width: "min(640px, calc(100% - 32px))",
    maxHeight: "calc(100% - max(12%, calc(max(32px, var(--med-titlebar-height)) + 8px)) - 16px)",
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    backgroundColor: tokens.menu,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    borderRadius: radius.palette,
    boxShadow: tokens.shadowPalette,
    overflow: "hidden",
    outline: "none",
  },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    margin: 0,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  // The search band: the glass, then the query. One hairline under it, the
  // palette's only rule.
  band: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    flexShrink: 0,
    boxSizing: "border-box",
    height: 54,
    paddingInlineStart: 18,
    paddingInlineEnd: 12,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.paletteRule,
    color: tokens.faint,
  },
  scopeSwitch: {
    borderWidth: 0,
    fontFamily: font.ui,
    minWidth: 106,
    justifyContent: "space-between",
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    flexShrink: 0,
    height: 36,
    paddingInline: 7,
    fontSize: 12,
    fontWeight: 500,
    color: { default: tokens.muted, ":hover": tokens.text },
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
    borderRadius: 8,
    cursor: "pointer",
  },
  field: {
    flex: "1",
    minWidth: 0,
    height: "100%",
    padding: 0,
    borderWidth: 0,
    outline: "none",
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 15,
    letterSpacing: "-0.006em",
    "::placeholder": { color: tokens.faint },
  },
  list: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
    maxHeight: 412,
    overflowY: "auto",
    boxSizing: "border-box",
    padding: listInset,
    // The selected row stops above the fade at the foot.
    scrollPaddingTop: listInset,
    scrollPaddingBottom: 44,
    outline: "none",
  },
  listMore: {
    maskImage: "linear-gradient(to bottom, #000 calc(100% - 44px), transparent)",
  },
  // A section: its label is 26px tall, 30 after the first section.
  group: { paddingTop: { default: 4, ":first-child": 0 } },
  section: {
    display: "flex",
    alignItems: "flex-end",
    boxSizing: "border-box",
    height: 26,
    paddingBottom: 7,
    paddingInlineStart: 12,
    paddingInlineEnd: 10,
    color: tokens.faint,
    fontSize: 11.5,
    fontWeight: 500,
    lineHeight: 1.2,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    boxSizing: "border-box",
    width: "100%",
    minHeight: 36,
    margin: 0,
    paddingBlock: 0,
    paddingInlineStart: 12,
    paddingInlineEnd: 10,
    borderWidth: 0,
    borderRadius: `calc(${radius.palette} - ${listInset})`,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 13,
    fontWeight: 400,
    lineHeight: 1.4,
    textAlign: "start",
    cursor: "default",
    outline: "none",
  },
  // Keep the previous list's space while its replacement is in flight.
  pending: (rows: number) => ({ height: 66 + Math.min(8, Math.max(1, rows)) * 50 }),
  detailedRow: { minHeight: 50 },
  detail: {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.muted,
    fontSize: 12,
  },
  rowOn: { backgroundColor: tokens.palettePick },
  rowIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: 16,
    height: 16,
    color: tokens.faint,
  },
  rowIconOn: { color: tokens.text },
  rowText: {
    flex: "1",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  match: { fontWeight: 600, color: "inherit" },
  // Quiet text at the row's end, such as a note's folder.
  aside: {
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "50%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.faint,
    fontSize: 12,
  },
  // The selected scope row's action, in place of its end text.
  action: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    color: tokens.muted,
    fontSize: 12,
    whiteSpace: "nowrap",
  },
  empty: {
    margin: 0,
    paddingTop: 40,
    paddingBottom: 44,
    paddingInline: 18,
    textAlign: "center",
    color: tokens.faint,
    fontSize: 13,
    overflowWrap: "anywhere",
  },
  // Under a list that stops at a limit: faint, so it reads as a footnote.
  capped: {
    flexShrink: 0,
    margin: 0,
    paddingTop: 4,
    paddingBottom: 10,
    paddingInline: 18,
    color: tokens.faint,
    fontSize: 12,
  },
});
