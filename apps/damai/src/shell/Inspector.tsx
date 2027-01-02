import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import { ArrowDownRight, ArrowUpLeft, History, Info, Link2, List, X } from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { Button, Icon, ui } from "../design/ui";
import { TouchKey } from "../design/TouchKey";
import { android } from "../design/platform";
import { displayName } from "../vault/records";
import type { Entry } from "../vault/types";
import { fileSize } from "./Asset";
import { usePluginEnabled } from "../pluginPreferences";
import { headerText, loadProperties } from "../editor/header";
import type { Controller } from "./controller";
import type { State } from "./workspace";
import type { LinkHit, NoteMetadata } from "../search/types";

const InspectorProperties = lazy(() =>
  loadProperties().then((m) => ({ default: m.InspectorProperties })),
);
const s = stylex.create({
  panel: {
    height: "100%",
    display: "flex",
    flexDirection: "column",
    backgroundColor: t.panel,
    minHeight: 0,
  },
  head: { gap: 3, height: 46, paddingInline: 12, userSelect: "none", flexShrink: 0 },
  list: { paddingInline: 10, paddingBlock: 12, paddingBottom: 40 },
  title: {
    fontSize: d.ui,
    lineHeight: "21px",
    fontWeight: 550,
    letterSpacing: "-.02em",
    marginInline: 8,
    marginBottom: 8,
  },
  links: {
    display: "flex",
    alignItems: "flex-start",
    gap: 7,
    overflowWrap: "anywhere",
    fontSize: "12.5px",
    lineHeight: 1.43,
    marginBottom: 1,
    width: "100%",
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: d.s,
    color: { default: t.muted, ":hover": t.ink },
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  props: { padding: 8, margin: 0, display: "grid", gap: 13, fontSize: "12.5px" },
  value: { margin: 0, marginTop: 3, overflowWrap: "anywhere" },
  gap: { marginTop: 21 },
  minor: { padding: 8, color: t.faint, fontSize: d.small },
  top: { marginTop: 1 },
  phoneHead: { paddingInlineStart: 15, paddingInlineEnd: 8, height: 64, gap: 6 },
  mobileSegments: {
    display: "flex",
    alignItems: "center",
    gap: 1,
    borderRadius: 24,
    backgroundColor: t.chosen,
    padding: 3,
  },
  materialSegments: { backgroundColor: t.well, padding: 0, gap: 2 },
  section: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: 36,
    minWidth: 0,
    flexGrow: 1,
    flexBasis: 0,
    paddingInline: 5,
    fontSize: "14px",
    fontWeight: 510,
    letterSpacing: "-.011em",
    borderRadius: 22,
    color: t.ink,
    "@media(max-width:360px)": { fontSize: "13px", letterSpacing: "-.02em" },
  },
  materialSection: { height: 42, letterSpacing: ".01em", color: t.muted },
  current: { backgroundColor: t.pop, boxShadow: t.miniShadow, fontWeight: 610 },
  materialCurrent: { backgroundColor: t.chosen, color: t.ink, fontWeight: 570 },
  phoneList: { touchAction: "pan-y", paddingInline: 14, paddingTop: 5 },
  phoneTitle: {
    fontSize: "20px",
    letterSpacing: "-.028em",
    fontWeight: 620,
    lineHeight: "26px",
    marginBottom: 12,
  },
  materialTitle: { letterSpacing: "-.006em", fontWeight: 510 },
  phoneRow: {
    minHeight: 46,
    paddingBlock: 11,
    borderRadius: d.m,
    gap: 10,
    color: t.ink,
    fontSize: "16px",
    lineHeight: 1.42,
    ":active": { backgroundColor: t.chosen },
  },
  materialRow: { minHeight: 48, letterSpacing: ".005em", borderRadius: 18 },
  phoneProps: { fontSize: "16px", gap: 18, padding: 15, backgroundColor: t.pop, borderRadius: d.l },
  history: {
    minHeight: 46,
    gap: 10,
    borderRadius: 24,
    backgroundColor: t.accentSoft,
    color: t.accent,
    paddingInline: 18,
  },
});
type InfoSet = { entry: Entry; meta?: NoteMetadata; from: LinkHit[]; to: LinkHit[] };
export function Inspector({ c, state }: { c: Controller; state: State }) {
  const { w } = c,
    entry = w.current;
  const [info, set] = useState<InfoSet>();
  useEffect(() => {
    if (!entry) return;
    let stale = false;
    const { id } = entry;
    void Promise.all([w.index.metadata(id), w.index.backlinks(id), w.index.outgoing(id)])
      .then(([meta, from, to]) => {
        if (!stale) set({ entry, meta, from, to });
      })
      .catch(w.error);
    return () => {
      stale = true;
    };
  }, [w, entry, state.revision]);
  const { mobile } = state;
  const material = mobile && android;
  const headStyle = [s.title, mobile && s.phoneTitle, material && s.materialTitle];
  const linkStyle = [s.links, mobile && s.phoneRow, material && s.materialRow];
  const tabs = [
    ["outline", List, "Outline"],
    ["links", Link2, "Links"],
    ["properties", Info, "Properties"],
  ] as const;
  const view = info?.entry.id === entry?.id ? info : undefined;
  return (
    <aside {...stylex.props(s.panel)} aria-label="Note details">
      <header {...stylex.props(ui.row, s.head, mobile && s.phoneHead)}>
        {mobile ? (
          <>
            <div
              role="group"
              aria-label="Note details"
              {...stylex.props(ui.fill, s.mobileSegments, material && s.materialSegments)}
            >
              {tabs.map(([detail, , name]) => (
                <button
                  key={detail}
                  type="button"
                  aria-pressed={state.detail === detail}
                  aria-label={name}
                  onClick={() => w.update({ detail })}
                  {...stylex.props(
                    s.section,
                    material && s.materialSection,
                    state.detail === detail && (material ? s.materialCurrent : s.current),
                  )}
                >
                  {detail === "properties" ? "Info" : name}
                </button>
              ))}
            </div>
            <TouchKey
              label="Close details"
              glyph="close"
              icon={X}
              onClick={() => c.run("view.inspector")}
            />
          </>
        ) : (
          <>
            {tabs.map(([detail, Symbol, name]) => (
              <Icon
                key={detail}
                icon={Symbol}
                label={name}
                xstyle={state.detail === detail && ui.selected}
                aria-pressed={state.detail === detail}
                onClick={() => w.update({ detail })}
              />
            ))}
            <span {...stylex.props(ui.fill)} />
            <Icon
              label="Close details"
              icon={X}
              shortcut={c.key("view.inspector")}
              onClick={() => c.run("view.inspector")}
            />
          </>
        )}
      </header>
      {entry && view && (
        <div {...stylex.props(s.list, ui.scroll, ui.fill, mobile && s.phoneList)}>
          {state.detail === "outline" && (
            <>
              {!mobile && <h2 {...stylex.props(headStyle)}>Outline</h2>}
              {!view.meta?.headings.length && <div {...stylex.props(s.minor)}>No headings</div>}
              {view.meta?.headings.map((h) => (
                <button
                  key={h.from}
                  {...stylex.props(linkStyle, h.level === 1 && ui.strong)}
                  style={{ paddingInlineStart: (h.level - 1) * 12 + 8 }}
                  onClick={() => void c.openHeading(view.entry, h).catch(w.error)}
                >
                  {h.title}
                </button>
              ))}
            </>
          )}
          {state.detail === "links" && (
            <>
              <h2 {...stylex.props(headStyle)}>Backlinks</h2>
              {!view.from.length && <div {...stylex.props(s.minor)}>No incoming links</div>}
              {view.from.map((hit) => (
                <button
                  key={hit.sourceId + hit.from}
                  {...stylex.props(linkStyle)}
                  onClick={(e) =>
                    c.open(hit.sourceId, {
                      seek: hit,
                      side: e.metaKey || e.ctrlKey ? "right" : undefined,
                    })
                  }
                >
                  <ArrowUpLeft
                    size={mobile ? 19 : 14}
                    {...stylex.props(s.top, mobile && ui.accent)}
                    aria-hidden
                  />
                  {displayName(hit.sourcePath)}
                </button>
              ))}
              <h2 {...stylex.props(headStyle, s.gap)}>Outgoing</h2>
              {!view.to.length && <div {...stylex.props(s.minor)}>No outgoing links</div>}
              {view.to.map((hit) => (
                <button
                  key={hit.from}
                  {...stylex.props(linkStyle, !!hit.reason && ui.faint)}
                  title={hit.reason ?? hit.destination}
                  onClick={(e) => {
                    void c
                      .follow(
                        entry,
                        hit.destination + (hit.fragment ? "#" + hit.fragment : ""),
                        hit.syntax,
                        e.ctrlKey || e.metaKey,
                      )
                      .catch(w.error);
                  }}
                >
                  <ArrowDownRight
                    size={mobile ? 19 : 14}
                    {...stylex.props(s.top, mobile && ui.accent)}
                    aria-hidden
                  />
                  {hit.alias || displayName(hit.destination) || hit.fragment}
                </button>
              ))}
            </>
          )}
          {state.detail === "properties" && (
            <>
              {!mobile && <h2 {...stylex.props(headStyle)}>Properties</h2>}
              <NoteProperties c={c} entry={entry} meta={view.meta} mobile={mobile} />
              {!entry.asset && c.w.vault.replica && (
                <Button xstyle={[s.gap, mobile && s.history]} onClick={() => c.run("note.history")}>
                  <History size={mobile ? 20 : 15} aria-hidden />
                  Version history
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function NoteProperties({
  c,
  entry,
  meta,
  mobile,
}: {
  c: Controller;
  entry: Entry;
  meta?: NoteMetadata;
  mobile: boolean;
}) {
  const documents = c.w.documents;
  const properties = usePluginEnabled("properties");
  const enabled = properties && !mobile && !entry.asset;
  const text = useSyncExternalStore(
    (listener) =>
      enabled
        ? documents.observeChanges((file, change) => {
            if (file === entry.id && change.touchesRange(0, 32770)) listener();
          })
        : () => {},
    () => (enabled ? headerText(documents.get(entry).doc) : ""),
  );
  const fileInfo = (structured: boolean): ReactNode => (
    <dl {...stylex.props(s.props, mobile && s.phoneProps)}>
      {[
        ["Path", entry.path],
        ["File modified", new Date(entry.updatedAt).toLocaleString()],
        [
          entry.asset ? "Size" : "Words",
          entry.asset
            ? fileSize(entry.asset.size)
            : (entry.text.match(/\S+/g)?.length ?? 0).toLocaleString(),
        ],
        ["Tags", (structured && meta?.bodyTags ? meta.bodyTags : meta?.tags)?.join(", ")],
        ["Aliases", structured ? undefined : meta?.aliases.join(", ")],
      ]
        .filter(([, v]) => v)
        .map(([key, value]) => (
          <div key={key}>
            <dt {...stylex.props(ui.faint, ui.small)}>{key}</dt>
            <dd {...stylex.props(s.value)}>{value}</dd>
          </div>
        ))}
    </dl>
  );
  if (!text) return fileInfo(false);
  return (
    <Suspense fallback={fileInfo(false)}>
      <InspectorProperties key={entry.id} c={c} entry={entry} text={text}>
        {fileInfo}
      </InspectorProperties>
    </Suspense>
  );
}
