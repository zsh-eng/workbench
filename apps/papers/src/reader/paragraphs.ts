// Paragraph inference is a display concern. Never feed this back into the
// source file. Keep text offsets stable for stored quotations and searches.
const terminal = /[.!?。！？…][\p{Pe}\p{Pf}"']*$/u;
const heading =
  /^(?:(?:\d+\.)*\d+\.?\s+)?(?:abstract|summary|introduction|background|methods?|results?|discussion|conclusion[s]?|references|acknowledg(?:e)?ments?)$/i;

export function startsParagraph(before: string, after: string, markdown: boolean) {
  const left = before.trimEnd(),
    right = after.trimStart();
  if (!left || !right || /[-‐\u00ad]$/u.test(left)) return false;
  if (sectionLevel(left) || sectionLevel(right)) return true;
  if (/^(?:[•‣◦▪]\s|\d+[.)]\s+\p{Lu})/u.test(right)) return true;
  if (/[,:;]$/.test(left) && !/^\s{2,}/.test(after)) return false;
  if (/\b(?:Fig|Eq|Dr|Prof|No|et al|e\.g|i\.e|vs)\.$/i.test(left)) return false;
  if (terminal.test(left) && !/^[\p{Ll}\p{Pe},:;]/u.test(right)) return true;
  // An authored one-line paragraph is common in Markdown projections.
  // Preserve a lower-case continuation or a hyphenated word as a soft wrap.
  return (
    markdown &&
    /^\p{Lu}/u.test(right) &&
    !/\b(?:a|of|the|at|in|on|from|to|by|and|or|for)$/i.test(left)
  );
}

export function textParagraphs(page: string) {
  const paragraphs: string[] = [];
  for (const raw of page.split(/\n\s*\n/)) {
    const block = raw.trim().replace(/-\n(?=\p{Ll})/gu, "");
    if (!block) continue;
    const lines = block.split("\n");
    // Some Zotero caches have already joined physical lines. Their single
    // newlines separate a running header, prose, block quotes or subheads.
    const reflowed =
      lines.filter((line) => line.length > 160).length >= Math.max(1, lines.length / 4);
    let part = lines[0];
    for (let i = 1; i < lines.length; i++) {
      if (reflowed || startsParagraph(lines[i - 1], lines[i], false)) {
        // This space already existed in the original flat cache projection.
        paragraphs.push(part + " ");
        part = lines[i];
      } else part += " " + lines[i];
    }
    paragraphs.push(part);
  }
  return paragraphs;
}

// Work after Markdown lexing and math, on direct prose only. Moving nodes
// preserves links, emphasis, IDs and the literal whitespace of the original.
// Never add paragraph boundaries inside tables, lists, code or blockquotes.
export function markdownParagraphs(root: HTMLElement) {
  for (const p of root.querySelectorAll<HTMLParagraphElement>(
    ":scope > p, :scope > section[data-page] > p",
  )) {
    const text = p.textContent;
    if (!text.includes("\n") || p.querySelector("br, .katex-display")) continue;
    const lines = text.split("\n");
    const boundaries: number[] = [];
    let offset = 0;
    for (let i = 1; i < lines.length; i++) {
      offset += lines[i - 1].length + 1;
      if (startsParagraph(lines[i - 1], lines[i], true)) boundaries.push(offset);
    }
    if (!boundaries.length) continue;
    let paragraph = p,
      index = 0;
    offset = 0;
    for (const node of [...p.childNodes]) {
      const end = offset + (node.textContent?.length ?? 0);
      let current = node;
      if (paragraph !== p) paragraph.append(current);
      while (index < boundaries.length && boundaries[index] <= end) {
        const at = boundaries[index++];
        if (!(current instanceof Text) || current.data[at - offset - 1] !== "\n") continue;
        current = current.splitText(at - offset);
        offset = at;
        const next = document.createElement("p");
        paragraph.after(next);
        next.append(current);
        paragraph = next;
      }
      offset = end;
    }
  }
}

type PdfItem = { str: string; hasEOL: boolean; transform: number[]; height: number };

// PDF-only Article offsets count the original extraction's UTF-16 units,
// including spaces at line endings and trimmed block boundaries. Collect
// visual breaks separately so an existing annotation never moves.
export function pdfParagraphs(items: (PdfItem | { type: string })[]) {
  const paragraphs: string[] = [];
  const breaks: number[] = [];
  let block = "";
  function end() {
    let start = block.length - block.trimStart().length;
    const last = block.trimEnd().length;
    for (const cut of breaks) {
      if (cut > start && cut < last) {
        paragraphs.push(block.slice(start, cut));
        start = cut;
      }
    }
    if (last > start) paragraphs.push(block.slice(start, last));
    block = "";
    breaks.length = 0;
  }
  let previous: { y: number; height: number; left: number } | undefined;
  let lineStart = true;
  for (const item of items) {
    if (!("str" in item)) continue;
    if (lineStart && item.str.trim()) {
      const y = item.transform[5],
        height = Math.max(item.height, 1),
        left = item.transform[4];
      if (previous && block) {
        const leading = (previous.y - y) / Math.max(previous.height, height);
        if (
          leading > 1.55 ||
          leading < -0.6 ||
          (left - previous.left > height * 0.7 && /[.!?]["'’”)]?\s*$/.test(block)) ||
          Math.abs(previous.height - height) > height * 0.22
        )
          breaks.push(block.length);
      }
      previous = { y, height, left };
      lineStart = false;
    }
    block += item.str;
    if (!item.hasEOL) continue;
    lineStart = true;
    // Preserve the original projection's spacing, including dehyphenation.
    if (/[-‐]$/.test(block)) block = block.slice(0, -1);
    else if (/[.!?]$/.test(block.trim()) && block.length > 220) end();
    else block += " ";
  }
  end();
  return paragraphs;
}

// Cached text has no Markdown markers. Promote only short standalone
// headings with strong evidence. Do not rewrite or trim the source string.
export function sectionLevel(text: string) {
  const value = text.trim();
  if (!value || value.length > 104) return 0;
  if (heading.test(value)) return 2;
  const match =
    /^((?:\d{1,2}\.){1,3}\d{1,2}|[1-9]\d?|[IVXLCDM]{1,7}\.|[A-H]\.)\.?\s+(\p{Lu}[\p{L}\d &,:/()'’–+?-]+)$/u.exec(
      value,
    );
  if (!match || match[2].split(/\s+/).length > 13) return 0;
  if (!/\p{L}{3}/u.test(match[2]) || /[,:-]$/u.test(value)) return 0;
  const prefix = match[1];
  if (/^\d/.test(prefix)) return Math.min(4, 2 + (prefix.match(/\./g)?.length ?? 0));
  return /^[A-H]\.$/.test(prefix) ? 3 : 2;
}

export function proseBlocks(value: string) {
  const intro = /^(abstract|summary|index terms|keywords)\s*[—–:]\s*(?=\p{Lu})/iu.exec(value);
  const result: { tag: string; text: string }[] = [];
  if (intro) {
    result.push({ tag: "h2", text: intro[0] });
    value = value.slice(intro[0].length);
  }
  const level = sectionLevel(value);
  if (level) return [...result, { tag: "h" + level, text: value }];
  // Very long cached paragraphs can be a whole column. Prefer boundaries
  // with a clear discourse cue, and retain every original UTF-16 unit.
  if (value.length > 1000) {
    let last = 0;
    for (const m of value.matchAll(
      /[.!?]["'”’)]?\s+(?=(?:In (?:this (?:work|paper|section|study)|particular|contrast|summary|practice)|However|More specifically|For (?:example|instance)|Finally|To (?:address|evaluate|illustrate)|We (?:then|first|also|now|next|further)|Another|On the other hand|As (?:shown|a result)|Figure \d+ shows)\b)/g,
    )) {
      const next = m.index + m[0].length;
      if (next - last < 350 || value.length - next < 140) continue;
      result.push({ tag: "p", text: value.slice(last, next) });
      last = next;
    }
    value = value.slice(last);
  }
  if (value) result.push({ tag: "p", text: value });
  return result;
}
