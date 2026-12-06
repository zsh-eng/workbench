/** One block of a Markdown document, in the subset that Med's threads, reviews and notes use. */
export type MarkdownBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "mermaid"; source: string };

/** Splits Markdown into blocks: headings, paragraphs, lists, quotes, fenced code, and Mermaid diagrams. */
export function parseBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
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
