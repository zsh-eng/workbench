import { useEffect, useMemo, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { ArrowLeft, Download, X } from "lucide-react";
import { composingKey } from "../design/platform";
import { d, t } from "../design/tokens.stylex";
import type { VaultBackend } from "../vault/backend";
import { downloadFile } from "../vault/transfer";
import { Icon } from "./controls";
import type { Head } from "./store";
import { describe } from "./stream";
import type { JournalFile, JournalFolder } from "./vault";

const s = stylex.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: "1 1 0",
    minHeight: 0,
    width: "100%",
    maxWidth: 724,
    marginInline: "auto",
    paddingInline: 14,
    color: t.ink,
  },
  bar: {
    display: "flex",
    alignItems: "center",
    gap: 3,
    paddingBlock: 6,
  },
  folders: { display: "flex", flex: 1, minWidth: 0, overflowX: "auto", gap: 2 },
  tab: {
    fontSize: d.ui,
    fontWeight: 500,
    paddingInline: "clamp(6px, 2vw, 11px)",
    minHeight: 30,
    borderRadius: d.m,
    color: t.faint,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    "@media (pointer:coarse)": { minHeight: 40 },
  },
  selected: { backgroundColor: t.chosen, color: t.ink },
  filter: {
    width: "100%",
    minWidth: 0,
    padding: "10px 11px",
    backgroundColor: t.panel,
    borderWidth: 0,
    borderRadius: d.m,
    fontSize: 14,
    color: t.ink,
    caretColor: t.accent,
    "@media (pointer:coarse)": { fontSize: 16 },
  },
  scroll: {
    flex: "1 1 0",
    overflowY: "auto",
    overscrollBehavior: "contain",
    paddingTop: 6,
    paddingBottom: "max(30px,env(safe-area-inset-bottom))",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingRight: 5,
    backgroundColor: { default: "transparent", ":hover": t.hover },
    borderRadius: d.m,
  },
  name: {
    flex: 1,
    minWidth: 0,
    padding: "11px 10px",
    fontSize: 14,
    textAlign: "left",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    letterSpacing: "-.012em",
  },
  detail: { display: "block", marginTop: 3, fontSize: d.small, color: t.faint },
  notice: { textAlign: "center", padding: 15, color: t.faint, fontSize: d.ui },
  more: { marginInline: "auto", display: "block" },
  source: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    color: t.prose,
    fontFamily: d.mono,
    fontSize: d.ui,
    lineHeight: 1.65,
    paddingInline: 10,
    userSelect: "text",
  },
});

const folders: JournalFolder[] = ["Documents", "Daily", "Attachments"];
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const batch = 75;

type Props = {
  vault: VaultBackend<JournalFile, JournalFolder>;
  open: (head: Head) => void;
  cancelOpen: () => void;
  close: () => void;
};

export function JournalFiles({ vault, open, close, cancelOpen }: Props) {
  const [folder, select] = useState<JournalFolder>("Documents");
  return (
    <section aria-label="Journal files" {...stylex.props(s.panel)}>
      <div {...stylex.props(s.bar)}>
        <div role="group" aria-label="Folders" {...stylex.props(s.folders)}>
          {folders.map((name) => (
            <button
              key={name}
              autoFocus={name === "Documents"}
              aria-pressed={folder === name}
              {...stylex.props(s.tab, folder === name && s.selected)}
              onClick={() => {
                cancelOpen();
                select(name);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <Icon label="Close files" glyph={X} onClick={close} />
      </div>
      <Folder key={folder} folder={folder} vault={vault} open={open} />
    </section>
  );
}

function Folder({
  vault,
  folder,
  open,
}: Pick<Props, "open" | "vault"> & { folder: JournalFolder }) {
  const [files, setFiles] = useState<JournalFile[]>();
  const [query, filter] = useState("");
  const [limit, show] = useState(batch);
  const [day, preview] = useState<string>();
  const [saveError, report] = useState("");
  const [listError, fail] = useState("");
  const [saving, busy] = useState(false);
  const download = useRef<AbortController | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    // A burst of sync notifications needs at most one follow-up scan.
    const request = new AbortController();
    const { signal } = request;
    let reading = false,
      pending = false;
    const refresh = () => {
      if (reading) {
        pending = true;
        return;
      }
      reading = true;
      void vault
        .list(folder, signal)
        .then(
          (rows) => {
            if (signal.aborted) return;
            setFiles(rows);
            fail("");
          },
          (error) => {
            if (!signal.aborted) fail(describe(error));
          },
        )
        .finally(() => {
          reading = false;
          if (pending && !signal.aborted) {
            pending = false;
            refresh();
          }
        });
    };
    const stop = vault.subscribe(refresh);
    refresh();
    return () => {
      stop();
      request.abort();
      download.current?.abort();
    };
  }, [vault, folder]);
  const save = async (file: JournalFile) => {
    if (download.current) return;
    const request = (download.current = new AbortController());
    busy(true);
    report("");
    try {
      await downloadFile(vault, file, request.signal);
    } catch (error) {
      if (!request.signal.aborted) report(describe(error));
    } finally {
      download.current = undefined;
      if (!request.signal.aborted) busy(false);
    }
  };
  const downloadButton = (file: JournalFile) => (
    <Icon
      label={"Download " + file.title}
      aria-description={file.path}
      glyph={Download}
      size={16}
      disabled={saving}
      onClick={() => void save(file)}
    />
  );

  const duplicates = useMemo(() => {
    const seen = new Set<string>(),
      repeated = new Set<string>();
    for (const file of files ?? []) {
      if (seen.has(file.title)) repeated.add(file.title);
      else seen.add(file.title);
    }
    return repeated;
  }, [files]);
  const detail = (file: JournalFile) => (
    <span {...stylex.props(s.detail)}>
      {date.format(file.updatedAt)}
      {duplicates.has(file.title) &&
        " · " + (file.kind === "attachment" ? file.ref.digest : file.id).slice(0, 8)}
    </span>
  );
  const needle = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      needle
        ? files?.filter(
            (f) => f.title.toLowerCase().includes(needle) || f.path.toLowerCase().includes(needle),
          )
        : files,
    [files, needle],
  );
  const current = day && files?.find((f) => f.id === day);
  const back = () => {
    preview(undefined);
    requestAnimationFrame(() => selection.current?.focus({ preventScroll: true }));
  };
  return (
    <>
      {(saveError || listError) && (
        <div role="alert" {...stylex.props(s.notice)}>
          {saveError || listError}
        </div>
      )}
      <input
        hidden={!!current}
        autoComplete="off"
        aria-label="Filter files"
        placeholder="Filter files"
        {...stylex.props(s.filter)}
        value={query}
        onChange={(e) => {
          filter(e.currentTarget.value);
          show(batch);
          if (list.current) list.current.scrollTop = 0;
        }}
      />
      <div hidden={!!current} ref={list} {...stylex.props(s.scroll)}>
        {matches?.slice(0, limit).map((file) => (
          <div key={file.id} title={file.path} {...stylex.props(s.row)}>
            {file.kind === "attachment" ? (
              <span {...stylex.props(s.name)}>
                {file.title}
                {detail(file)}
              </span>
            ) : (
              <button
                aria-label={"Open " + file.title}
                aria-description={file.path}
                {...stylex.props(s.name)}
                onClick={(e) => {
                  if (file.kind === "document") open(file.head);
                  else {
                    selection.current = e.currentTarget;
                    preview(file.id);
                  }
                }}
              >
                {file.title}
                {file.kind === "document" && detail(file)}
              </button>
            )}
            {downloadButton(file)}
          </div>
        ))}
        {!matches?.length && !listError && (
          <div role="status" {...stylex.props(s.notice)}>
            {!files ? "Loading files…" : needle ? "No matching files" : "No files yet"}
          </div>
        )}
        {matches && matches.length > limit && (
          <button {...stylex.props(s.tab, s.more)} onClick={() => show(limit + batch)}>
            More files
          </button>
        )}
      </div>
      {current && (
        <Daily vault={vault} file={current} back={back}>
          {downloadButton(current)}
        </Daily>
      )}
    </>
  );
}

function Daily({
  vault,
  file,
  back,
  children,
}: {
  vault: VaultBackend<JournalFile, JournalFolder>;
  file: JournalFile;
  back: () => void;
  children: React.ReactNode;
}) {
  const [source, set] = useState<string>();
  const [issue, report] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void vault
      .read(file)
      .then((blob) => blob.text())
      .then(
        (text) => {
          if (live) {
            set(text);
            report("");
          }
        },
        (error) => {
          if (live) report(describe(error));
        },
      );
    return () => {
      live = false;
    };
  }, [vault, file]);
  useEffect(() => {
    const leave = (e: Event) => {
      if (
        e.defaultPrevented ||
        panel.current?.closest("[inert]") ||
        panel.current?.closest("main")?.querySelector('header button[aria-expanded="true"]') ||
        document.querySelector("dialog[open]")
      )
        return;
      e.preventDefault();
      back();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !composingKey(e)) leave(e);
    };
    document.addEventListener("keydown", key);
    window.addEventListener("damai:journal-back", leave, true);
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener("damai:journal-back", leave, true);
    };
  }, [back]);
  return (
    <>
      <div ref={panel} {...stylex.props(s.bar)}>
        <Icon glyph={ArrowLeft} label="Back to files" autoFocus onClick={back} />
        <span {...stylex.props(s.name)}>{file.title}</span>
        {children}
      </div>
      {issue ? (
        <div role="alert" {...stylex.props(s.notice)}>
          {issue}
        </div>
      ) : (
        <pre
          role="region"
          tabIndex={0}
          aria-label="Daily Markdown"
          {...stylex.props(s.scroll, s.source)}
        >
          {source ?? "Loading…"}
        </pre>
      )}
    </>
  );
}
