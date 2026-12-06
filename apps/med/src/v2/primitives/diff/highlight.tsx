import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { tokens } from "@/v2/theme/tokens.stylex";

const TS_KEYWORDS = new Set([
  "export",
  "import",
  "from",
  "function",
  "const",
  "let",
  "var",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "type",
  "interface",
  "readonly",
  "async",
  "await",
  "new",
  "throw",
  "try",
  "catch",
  "true",
  "false",
  "null",
  "undefined",
  "typeof",
  "in",
  "of",
  "as",
]);

const TOKEN_RE =
  /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*\()|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

type SyntaxKind = "comment" | "string" | "number" | "keyword" | "call";

/** Lightweight syntax tinting using Codex Dark / Codex Light token colours. */
export function highlightCodeLine(text: string): ReactNode {
  if (!text) return " ";
  const nodes: ReactNode[] = [];
  let cursor = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    if (match.index > cursor) {
      nodes.push(text.slice(cursor, match.index));
    }
    const token = match[0];
    let kind: SyntaxKind | null = null;
    if (token.startsWith("//")) {
      kind = "comment";
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) {
      kind = "string";
    } else if (/^\d/.test(token)) {
      kind = "number";
    } else if (TS_KEYWORDS.has(token)) {
      kind = "keyword";
    } else if (text[match.index + token.length] === "(") {
      kind = "call";
    }
    if (kind) {
      nodes.push(
        <span key={idx++} {...stylex.props(syntaxStyles[kind])}>
          {token}
        </span>,
      );
    } else {
      nodes.push(token);
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

const styles = stylex.create({
  syntaxKeyword: { color: tokens.synKw },
  syntaxString: { color: tokens.synStr },
  syntaxComment: { color: tokens.synCmt, fontStyle: "italic" },
  syntaxNumber: { color: tokens.synNum },
  syntaxCall: { color: tokens.synFn },
});

const syntaxStyles = {
  keyword: styles.syntaxKeyword,
  string: styles.syntaxString,
  comment: styles.syntaxComment,
  number: styles.syntaxNumber,
  call: styles.syntaxCall,
} satisfies Record<SyntaxKind, unknown>;
