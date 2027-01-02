import { usePluginEnabled } from "../pluginPreferences";
import { plugin, unavailable } from "../plugins";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import { Download, ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import { Button, DocIcon, Icon, ui } from "../design/ui";
import { d, t } from "../design/tokens.stylex";
import { mime } from "../vault/transfer";
import { displayName } from "../vault/records";
import type { Entry } from "../vault/types";
import type { Controller } from "./controller";

const s = stylex.create({
  viewer: {
    width: "100%",
    height: "100%",
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
  },
  controls: {
    paddingBlock: 8,
    paddingInline: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: t.border,
    gap: 5,
    justifyContent: "center",
    fontVariantNumeric: "tabular-nums",
    fontSize: d.small,
  },
  scroll: {
    display: "flex",
    alignItems: "safe center",
    justifyContent: "safe center",
    minHeight: 0,
    overflow: "auto",
    flexGrow: 1,
    touchAction: "pan-x pan-y pinch-zoom",
    backgroundColor: t.panel,
    overscrollBehavior: "contain",
  },
  fit: { maxWidth: "100%", maxHeight: "100%", objectFit: "contain" },
  text: {
    margin: "auto",
    width: "100%",
    maxWidth: "76ch",
    height: "100%",
    padding: "32px 22px",
    fontFamily: d.mono,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  size: { color: t.muted, minWidth: 60, textAlign: "center", fontSize: d.small },
  unknown: { alignItems: "center", justifyItems: "center" },
});
export function fileSize(n: number) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}
type AssetProps = { entry: Entry; c: Controller };

const loadPdf = plugin(
  "pdf",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("./Pdf"),
);

// Keep the download available even when a previous offline install is
// missing the preview chunk.
const Pdf = lazy(() =>
  loadPdf().catch(() => ({ default: ({ children }: { children: ReactNode }) => children })),
);

export function Asset({ entry, c, pane, tab }: AssetProps & { pane: string; tab: string }) {
  const preview = usePluginEnabled("pdf");
  if (mime(entry.path) !== "application/pdf") return <Media entry={entry} c={c} />;
  const download = () => c.run("note.export", entry.id);
  if (!preview)
    return (
      <div {...stylex.props(ui.empty, s.unknown)}>
        <DocIcon path={entry.path} size={40} />
        <p>PDF viewer is off.</p>
        <Button onClick={download} xstyle={ui.outline}>
          Download file
        </Button>
        <Button onClick={() => c.w.layer({ type: "preferences", page: "plugins" })}>
          Manage plugins
        </Button>
      </div>
    );
  return (
    <Suspense
      fallback={
        <p role="status" {...stylex.props(ui.empty)}>
          Opening PDF…
        </p>
      }
    >
      <Pdf
        key={entry.asset!.digest}
        entry={entry}
        vault={c.w.vault}
        positions={c.pdfPositions}
        pane={pane}
        tab={tab}
        size={fileSize(entry.asset!.size)}
        download={download}
      >
        <div {...stylex.props(ui.empty, s.unknown)}>
          <DocIcon path={entry.path} size={40} />
          <p role="status">Couldn’t preview this PDF.</p>
          <Button onClick={download} xstyle={ui.outline}>
            <Download size={16} aria-hidden /> Download file
          </Button>
        </div>
      </Pdf>
    </Suspense>
  );
}

function Media({ entry, c }: AssetProps) {
  const [url, setURL] = useState(""),
    [zoom, setZoom] = useState<number>();
  const [text, setText] = useState("");
  const type = mime(entry.path);
  useEffect(() => {
    let stopped = false,
      src = "";
    void c.w.vault
      .read(entry)
      .then(async (blob) => {
        if (stopped) return;
        if (type === "text/csv" || entry.path.endsWith(".canvas")) {
          const part = await blob.slice(0, 2 ** 20).text();
          if (!stopped) setText(part);
        }
        if (stopped) return;
        src = URL.createObjectURL(blob);
        setURL(src);
      })
      .catch(c.w.error);
    return () => {
      stopped = true;
      if (src) URL.revokeObjectURL(src);
    };
  }, [entry, c, type]);
  const image = type.startsWith("image/");
  return (
    <div {...stylex.props(s.viewer)}>
      <div {...stylex.props(s.scroll)}>
        {!url ? null : image ? (
          <img
            alt={displayName(entry.path)}
            src={url}
            {...stylex.props(!zoom && s.fit)}
            style={zoom ? { width: zoom + "%", flexShrink: 0 } : undefined}
            onDoubleClick={() => setZoom(zoom ? undefined : 150)}
          />
        ) : type.startsWith("audio/") ? (
          <audio src={url} controls aria-label={entry.path} />
        ) : type.startsWith("video/") ? (
          <video src={url} controls playsInline aria-label={entry.path} {...stylex.props(s.fit)} />
        ) : text ? (
          <pre {...stylex.props(s.text)}>{text}</pre>
        ) : (
          <div {...stylex.props(ui.empty, s.unknown)}>
            <DocIcon path={entry.path} size={44} />
            {displayName(entry.path)}
          </div>
        )}
      </div>
      <div {...stylex.props(ui.row, s.controls)}>
        {image && (
          <>
            <Icon
              label="Zoom out"
              icon={ZoomOut}
              onClick={() => setZoom(Math.max(25, (zoom ?? 100) - 25))}
            />
            <span {...stylex.props(s.size)}>{zoom ? zoom + "%" : "Fit"}</span>
            <Icon
              label="Zoom in"
              icon={ZoomIn}
              onClick={() => setZoom(Math.min(600, (zoom ?? 100) + 25))}
            />
            <Icon label="Fit image" icon={Maximize2} onClick={() => setZoom(undefined)} />
            <span {...stylex.props(ui.divide)} />
          </>
        )}
        <span {...stylex.props(s.size)}>{fileSize(entry.asset!.size)}</span>
        <Icon
          label="Download file"
          icon={Download}
          onClick={() => c.run("note.export", entry.id)}
        />
      </div>
    </div>
  );
}
