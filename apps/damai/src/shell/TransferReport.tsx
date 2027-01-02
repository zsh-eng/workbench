import { useEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { FileWarning, X } from "lucide-react";
import { Button, Icon, ui } from "../design/ui";
import { d, t } from "../design/tokens.stylex";
import type { Controller } from "./controller";
import type { Report } from "./workspace";

const s = stylex.create({
  report: {
    padding: 18,
    gap: 14,
    color: t.ink,
    fontSize: d.ui,
    maxHeight: "min(78dvh,720px)",
    overflow: "auto",
  },
  title: { fontSize: "16px", fontWeight: 600 },
  message: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.5 },
  issues: { display: "grid", gap: 10, overflowWrap: "anywhere", maxHeight: "35dvh" },
  buttons: { flexWrap: "wrap", gap: 6 },
  action: { minHeight: 30, "@media(pointer:coarse)": { minHeight: 44 } },
});
const title = (kind: Report["kind"]) => (kind === "import" ? "Import report" : "ZIP export review");

export function ReportActions({ c, menu = false }: { c: Controller; menu?: boolean }) {
  const [reports, set] = useState<Report[]>([]);
  useEffect(() => {
    const replica = c.w.vault.replica;
    if (!replica) return;
    let active = true;
    void Promise.all(
      ["import", "export"].map((kind) => replica.meta<Report>("report." + kind)),
    ).then((items) => {
      if (active) set(items.filter((item): item is Report => !!item));
    }, c.w.error);
    return () => {
      active = false;
    };
  }, [c]);
  return reports.map((report) => (
    <Button
      key={report.kind}
      role={menu ? "menuitem" : undefined}
      xstyle={[menu && ui.listItem, s.action]}
      onClick={() => c.w.update({ layer: { type: "report", report }, drawer: undefined })}
    >
      <FileWarning size={16} aria-hidden />
      {title(report.kind)}
    </Button>
  ));
}

export function TransferReport({ c, report }: { c: Controller; report: Report }) {
  const result = report.kind === "import" ? report.result : undefined;
  return (
    <section {...stylex.props(ui.col, s.report)}>
      <header {...stylex.props(ui.row)}>
        <h2 {...stylex.props(ui.fill, s.title)}>{title(report.kind)}</h2>
        <Icon icon={X} label="Close" onClick={c.dismiss} />
      </header>
      <p {...stylex.props(ui.tip)}>
        {c.w.profile.name} · {new Date(report.at).toLocaleString()}
      </p>
      {result && report.kind === "import" ? (
        <>
          <p>
            {result.imported} added · {result.same} unchanged · {result.conflicts} conflicts ·{" "}
            {result.skipped} skipped · {result.failed} failed
          </p>
          <div {...stylex.props(ui.scroll, s.issues)}>
            {result.issues.map(({ path, reason }, index) => (
              <div key={index}>
                {path}
                <div {...stylex.props(ui.tip)}>{reason}</div>
              </div>
            ))}
            {result.issues.length < result.conflicts + result.skipped + result.failed && (
              <p>Showing the first {result.issues.length} issues.</p>
            )}
          </div>
          <p {...stylex.props(ui.tip)}>
            Keep the originals. Rename conflicting files or move hidden files out of excluded
            folders, then select them again. Identical files will be skipped.
          </p>
          <div {...stylex.props(ui.row, s.buttons)}>
            <Button xstyle={s.action} onClick={() => c.choose(false, false, report.parent)}>
              Choose files
            </Button>
            <Button xstyle={s.action} onClick={() => c.choose(true, false, report.parent)}>
              Choose folder
            </Button>
            <Button
              xstyle={s.action}
              onClick={() =>
                void navigator.clipboard
                  .writeText(result.issues.map((i) => i.path).join("\n"))
                  .then(() => c.w.notify("Paths copied"), c.w.error)
              }
            >
              Copy paths
            </Button>
          </div>
        </>
      ) : (
        report.kind === "export" && (
          <>
            <p {...stylex.props(ui.scroll, s.message)}>{report.warning}</p>
            <Button
              xstyle={[ui.primary, s.action]}
              onClick={() => void c.exportAll(report).catch(c.w.error)}
            >
              Save ZIP anyway
            </Button>
          </>
        )
      )}
    </section>
  );
}
