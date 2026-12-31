import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  FileArchive,
  ChevronRight,
  Cloud,
  type LucideIcon,
} from "lucide-react";
import { d, t } from "../design/tokens.stylex";
import { saveAs } from "../vault/transfer";
import type { BackupInfo, BackupOptions } from "./archive";
import type { Journal } from "./store";
import { describe } from "./stream";

const s = stylex.create({
  details: { padding: 15, display: "flex", alignItems: "center", gap: 13 },
  date: { fontSize: 15, fontWeight: 580, letterSpacing: "-.014em", lineHeight: 1.3 },
  facts: { fontSize: d.ui, lineHeight: "1.55", color: t.muted, marginTop: 5 },
  factsIcon: { color: t.accent, flexShrink: 0 },
  progress: { minHeight: 44, paddingInline: "14px 3px" },
  confirm: {
    minHeight: 134,
    display: "flex",
    gap: 13,
    flexDirection: "column",
    justifyContent: "space-between",
    marginTop: 4,
  },
  group: { borderRadius: d.xl, overflow: "hidden", backgroundColor: t.panel },
  action: {
    display: "flex",
    gap: 11,
    alignItems: "center",
    width: "100%",
    padding: "0 14px",
    minHeight: 44,
    backgroundColor: { default: "transparent", ":hover": t.hover, ":active": t.chosen },
    fontWeight: 510,
    fontSize: 14,
    textAlign: "start",
    color: t.ink,
    outlineOffset: -3,
    ":disabled": { opacity: 0.6 },
  },
  glyph: { color: t.muted, flexShrink: 0 },
  label: { flex: 1 },
  separator: { backgroundColor: t.border, height: 1, marginInlineStart: 42 },
  note: {
    fontSize: d.ui,
    lineHeight: "1.5",
    color: t.muted,
    margin: "-4px 1px 0",
    textWrap: "pretty",
  },
  badge: {
    display: "flex",
    alignItems: "center",
    color: t.accent,
    fontSize: d.small,
    fontWeight: 530,
    gap: 4,
  },
  warn: { color: t.danger },
  scan: { fontVariantNumeric: "tabular-nums", fontSize: d.ui, color: t.muted },
  row: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 },
  secondary: {
    paddingInline: 14,
    fontWeight: 520,
    fontSize: 14,
    borderRadius: 99,
    height: 38,
    color: t.ink,
    backgroundColor: { default: "transparent", ":hover": t.hover },
  },
  commit: { backgroundColor: { default: t.ink, ":hover": t.prose }, color: t.canvas },
});

type Job = "Backing up" | "Checking backup" | "Restoring";
type Restore = { file: File; info: BackupInfo };
const label = (n: number, singular: string, plural: string) =>
  n.toLocaleString() + " " + (n === 1 ? singular : plural);

function Action({
  icon: Symbol,
  label,
  activate,
  disabled = false,
  more = false,
}: {
  icon: LucideIcon;
  label: string;
  activate: () => void;
  disabled?: boolean;
  more?: boolean;
}) {
  return (
    <button type="button" onClick={activate} disabled={disabled} {...stylex.props(s.action)}>
      <Symbol aria-hidden size={17} strokeWidth={1.7} {...stylex.props(s.glyph)} />
      <span {...stylex.props(s.label)}>{label}</span>
      {more && <ChevronRight aria-hidden size={15} strokeWidth={1.7} {...stylex.props(s.glyph)} />}
    </button>
  );
}

export function BackupPanel({
  db,
  restore,
  summary,
  publishing,
  publish,
  connect,
  ready,
}: {
  db: Journal;
  summary: (badge?: ReactNode) => ReactNode;
  publishing: boolean;
  publish: (saving: boolean) => void;
  restore: boolean;
  connect?: () => void;
  ready: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null),
    controller = useRef<AbortController | undefined>(undefined);
  const [preview, setPreview] = useState<Restore>();
  const [job, busy] = useState<Job>();
  const [detail, step] = useState("");
  const [delayed, showProgress] = useState(false);
  const [status, done] = useState("");
  const [error, fail] = useState("");
  useEffect(() => () => controller.current?.abort(), []);
  const run = async (job: Job, fn: (options: BackupOptions) => Promise<void>) => {
    if (controller.current) return;
    const work = (controller.current = new AbortController());
    busy(job);
    step("");
    fail("");
    done("");
    const timer = window.setTimeout(() => showProgress(true), 180);
    let last = 0;
    const progress = (n: number, total: number) => {
      if (!total || work.signal.aborted || (n !== total && performance.now() - last < 120)) return;
      last = performance.now();
      step(n.toLocaleString() + " / " + total.toLocaleString());
    };
    try {
      await fn({ signal: work.signal, progress });
    } catch (e) {
      if (
        e instanceof DOMException &&
        ["AbortError", "TransactionInactiveError", "InvalidStateError"].includes(e.name)
      ) {
        if (e.name !== "AbortError" || !work.signal.aborted)
          fail("The transfer was interrupted. Try again.");
      } else fail(describe(e) || "Couldn’t finish the transfer. Try again.");
    } finally {
      window.clearTimeout(timer);
      showProgress(false);
      publish(false);
      controller.current = undefined;
      busy(undefined);
    }
  };
  function backup() {
    void run("Backing up", async (options) => {
      const { file, info } = await db.backup(options);
      const date = new Date(info.savedAt);
      const suffix = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 10);
      const native = window.damaiNative;
      if (native && !native.saveJournalBackup) throw Error("Update Damai to save Journal backups.");
      const name = "Journal " + suffix + ".tar";
      const saved = native?.saveJournalBackup
        ? await native.saveJournalBackup(file, name, options.signal, () => publish(true))
        : await saveAs(file, name, options.signal);
      if (saved) done(window.damaiNative ? "Backup saved" : "Download requested");
    });
  }
  function inspect(open: (signal?: AbortSignal) => File | undefined | Promise<File | undefined>) {
    void run("Checking backup", async ({ signal }) => {
      const file = await open(signal);
      if (!file) return;
      const info = await db.inspectBackup(file, signal);
      signal?.throwIfAborted();
      setPreview({ file, info });
    });
  }
  function choose() {
    const pick = window.damaiNative?.pickJournalBackup;
    if (pick) inspect(pick);
    else picker.current?.click();
  }
  function confirm({ info, file }: Restore) {
    void run("Restoring", async (options) => {
      await db.restoreBackup(file, info, options);
      setPreview(undefined);
      done("Restored");
    });
  }
  const working = job && delayed;
  const cancel = () => controller.current?.abort();
  const progress = (
    <div {...stylex.props(s.row, s.progress)} role="status">
      <span {...stylex.props(s.label, s.scan)}>
        {publishing ? (
          "Saving file…"
        ) : (
          <>
            {job}… {detail}
          </>
        )}
      </span>
      {!publishing && (
        <button type="button" {...stylex.props(s.secondary)} onClick={cancel}>
          Cancel
        </button>
      )}
    </div>
  );
  return (
    <>
      {preview ? (
        <>
          <div role="status" {...stylex.props(s.group, s.details)}>
            <FileArchive size={21} strokeWidth={1.65} aria-hidden {...stylex.props(s.factsIcon)} />
            <div>
              <div {...stylex.props(s.date)}>
                {new Date(preview.info.savedAt).toLocaleString(undefined, {
                  dateStyle: "long",
                  timeStyle: "short",
                })}
              </div>
              <div {...stylex.props(s.facts)}>
                {label(preview.info.entries, "entry", "entries")} ·{" "}
                {label(preview.info.revisions, "version", "versions")} ·{" "}
                {label(preview.info.files, "file", "files")}
              </div>
            </div>
          </div>
          <div {...stylex.props(s.confirm)}>
            <p {...stylex.props(s.note)}>
              Restore this backup to the Journal on this device? Entries stay here until you choose
              to sync.
            </p>
            {working ? (
              progress
            ) : (
              <div {...stylex.props(s.row)}>
                <button
                  type="button"
                  {...stylex.props(s.secondary)}
                  onClick={() => {
                    if (job) cancel();
                    else {
                      setPreview(undefined);
                      fail("");
                    }
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!!job}
                  {...stylex.props(s.secondary, s.commit)}
                  onClick={() => confirm(preview)}
                >
                  Restore Journal
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {summary(
            status && (
              <div role="status" {...stylex.props(s.badge)}>
                <Check size={14} aria-hidden />
                {status}
              </div>
            ),
          )}
          <div {...stylex.props(s.group)}>
            {working ? (
              progress
            ) : (
              <Action
                icon={restore ? ArrowUpFromLine : ArrowDownToLine}
                label={restore ? "Restore from file…" : "Back up to file"}
                activate={restore ? choose : backup}
                disabled={!ready || !!job}
              />
            )}
            {connect && (
              <>
                <div {...stylex.props(s.separator)} />
                <Action
                  icon={Cloud}
                  more
                  disabled={!!job}
                  label="Connect to a hub"
                  activate={connect}
                />
              </>
            )}
          </div>
          <input
            ref={picker}
            hidden
            type="file"
            accept=".tar,application/x-tar"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) inspect(() => file);
            }}
          />
          <p {...stylex.props(s.note)}>
            {restore
              ? "Choose a Damai Journal backup. Only an empty, unpaired Journal can be restored."
              : "Backups include saved entries, earlier versions and original files. Keep the unencrypted file private. Drafts stay on this device."}
          </p>
        </>
      )}
      {error && (
        <div role="alert" {...stylex.props(s.note, s.warn)}>
          {error}
        </div>
      )}
    </>
  );
}
