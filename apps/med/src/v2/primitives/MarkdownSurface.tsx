import { useEffect, useRef, useState } from "react";
import type { Mounted } from "pele/lazy";
import { V2Icon } from "../theme/icons";

/** Renders a live Mermaid diagram via Pele inheriting scoped `--v2-*` / `--pele-*` tokens. */
export function MermaidDiagram({ source, caption }: { source: string; caption?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let mounted: Mounted | undefined;
    const el = hostRef.current;
    if (!el) return;
    el.innerHTML = "";
    setError(null);
    void import("pele/lazy")
      .then(async (pele) => {
        const type = pele.detectType(source);
        if (type && !pele.registered(type)) await pele.load(type);
        if (cancelled || !hostRef.current) return;
        mounted = pele.mount(hostRef.current, source, {
          fontSize: 12.5,
          padding: 8,
          links: false,
          images: false,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not draw diagram.");
      });
    return () => {
      cancelled = true;
      mounted?.destroy();
    };
  }, [source]);

  return (
    <div
      data-slot="mermaid-diagram"
      style={{
        margin: "10px 0",
        borderRadius: "var(--v2-radius-md)",
        border: "1px solid var(--v2-line)",
        background: "var(--v2-panel)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "5px 10px",
          borderBottom: "1px solid var(--v2-line)",
          fontSize: 11,
          color: "var(--v2-muted)",
        }}
      >
        <span>{caption ?? "Mermaid diagram"}</span>
        <button
          type="button"
          className="v2-btn v2-btn-ghost"
          style={{ height: 20, padding: "0 6px", fontSize: 11 }}
          onClick={() => {
            if (!navigator.clipboard) return;
            void navigator.clipboard
              .writeText(source)
              .then(() => {
                setCopied(true);
                if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
                copyTimerRef.current = window.setTimeout(() => setCopied(false), 1200);
              })
              .catch(() => {});
          }}
        >
          {copied ? "Copied" : "Copy source"}
        </button>
      </div>
      {error && (
        <pre
          className="v2-mono"
          style={{
            margin: 0,
            padding: 12,
            fontSize: 11.5,
            color: "var(--v2-muted)",
            overflowX: "auto",
          }}
        >
          {source}
        </pre>
      )}
      <div
        ref={hostRef}
        style={{
          padding: "12px 14px",
          display: error ? "none" : "flex",
          justifyContent: "center",
          overflowX: "auto",
          minHeight: 72,
        }}
      />
    </div>
  );
}

type ParsedBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "mermaid"; source: string };

export function parseBlocks(markdown: string): ParsedBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ParsedBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^```(.*)$/.exec(line);
    if (fence) {
      const lang = (fence[1] ?? "").trim().split(/\s+/)[0] ?? "";
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!)) {
        body.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      if (lang === "mermaid") blocks.push({ kind: "mermaid", source: body.join("\n") });
      else blocks.push({ kind: "code", lang: lang || "text", code: body.join("\n") });
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const text = heading[2]!.trim();
      if (text) blocks.push({ kind: "heading", level: heading[1]!.length as 1 | 2 | 3, text });
      i++;
      continue;
    }
    if (line.startsWith("> ")) {
      const quoted: string[] = [];
      while (i < lines.length && lines[i]!.startsWith("> ")) {
        quoted.push(lines[i]!.slice(2));
        i++;
      }
      blocks.push({ kind: "quote", text: quoted.join(" ") });
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ kind: "list", items });
      continue;
    }
    const para: string[] = [];
    do {
      para.push(lines[i]!);
      i++;
    } while (
      i < lines.length &&
      lines[i]!.trim() &&
      !lines[i]!.startsWith("```") &&
      !/^#{1,3}\s+/.test(lines[i]!) &&
      !/^[-*]\s+/.test(lines[i]!) &&
      !lines[i]!.startsWith("> ")
    );
    blocks.push({ kind: "paragraph", text: para.join(" ") });
  }
  return blocks;
}

/** Renders inline bold, code, and Obsidian `[[wikilinks]]`. */
function renderInline(text: string, onWikiLink?: (target: string) => void) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("[[") && part.endsWith("]]")) {
      const raw = part.slice(2, -2);
      const [target, alias] = raw.split("|");
      return (
        <button
          key={index}
          type="button"
          onClick={() => onWikiLink?.(target!)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "0 4px",
            margin: "0 1px",
            borderRadius: 4,
            border: 0,
            borderBottom: "1px solid var(--v2-line-strong)",
            background: "var(--v2-fill)",
            color: "var(--v2-text)",
            fontFamily: "var(--v2-font-ui)",
            fontSize: "0.93em",
            fontWeight: 480,
            cursor: "pointer",
          }}
        >
          <V2Icon name="note" size={11} style={{ color: "var(--v2-muted)" }} />
          {alias ?? target}
        </button>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

/** Unified Markdown render surface for threads, guided reviews, PR descriptions, and Obsidian notes. */
export function MarkdownSurface({
  markdown,
  onWikiLink,
}: {
  markdown: string;
  onWikiLink?: (target: string) => void;
}) {
  const blocks = parseBlocks(markdown);
  return (
    <div className="v2-prose" data-slot="markdown-surface">
      {blocks.map((block, index) => {
        if (block.kind === "heading") {
          if (block.level === 1) return <h1 key={index}>{renderInline(block.text, onWikiLink)}</h1>;
          if (block.level === 2) return <h2 key={index}>{renderInline(block.text, onWikiLink)}</h2>;
          return <h3 key={index}>{renderInline(block.text, onWikiLink)}</h3>;
        }
        if (block.kind === "quote") {
          return <blockquote key={index}>{renderInline(block.text, onWikiLink)}</blockquote>;
        }
        if (block.kind === "list") {
          return (
            <ul key={index}>
              {block.items.map((item, idx) => (
                <li key={idx}>{renderInline(item, onWikiLink)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "mermaid") {
          return <MermaidDiagram key={index} source={block.source} />;
        }
        if (block.kind === "code") {
          return (
            <div
              key={index}
              style={{
                margin: "10px 0",
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-line)",
                background: "var(--v2-code-bg)",
                overflow: "hidden",
              }}
            >
              <div
                className="v2-mono"
                style={{
                  padding: "4px 10px",
                  borderBottom: "1px solid var(--v2-line)",
                  fontSize: 11,
                  color: "var(--v2-faint)",
                }}
              >
                {block.lang}
              </div>
              <pre
                className="v2-mono"
                style={{
                  margin: 0,
                  padding: "10px 12px",
                  fontSize: 12,
                  lineHeight: 1.55,
                  overflowX: "auto",
                  color: "var(--v2-text)",
                }}
              >
                {block.code}
              </pre>
            </div>
          );
        }
        return <p key={index}>{renderInline(block.text, onWikiLink)}</p>;
      })}
    </div>
  );
}
