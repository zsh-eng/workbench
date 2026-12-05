import { parseCssDeclarations } from "./font-face-parser";
import type { BookStylesheet } from "./types";

export interface CssRule {
  selector: string;
  declarations: Map<string, string>;
  specificity: number;
  order: number;
}

export interface CascadedStyle {
  declarations: Map<string, string>;
}

export interface CssRuleIndex {
  readonly size: number;
  readonly byId: Map<string, CssRule[]>;
  readonly byClass: Map<string, CssRule[]>;
  readonly byTag: Map<string, CssRule[]>;
  readonly universal: CssRule[];
}

interface ParseCssRulesOptions {
  includeDeclarations?: (declarations: Map<string, string>) => boolean;
}

const PARSED_STYLESHEET_CACHE_MAX = 64;
const parsedStylesheetCache = new Map<string, CssRule[]>();

function parseSingleStylesheetRules(cssText: string): CssRule[] {
  const cached = parsedStylesheetCache.get(cssText);
  if (cached) return cached;

  const rules: CssRule[] = [];
  const cleaned = stripCssComments(cssText);
  let cursor = 0;
  let order = 0;

  while (cursor < cleaned.length) {
    const openIndex = cleaned.indexOf("{", cursor);
    if (openIndex === -1) break;

    const selectorText = cleaned.slice(cursor, openIndex).trim();
    const closeIndex = findMatchingBrace(cleaned, openIndex);
    if (closeIndex === -1) break;

    cursor = closeIndex + 1;
    if (!selectorText || selectorText.startsWith("@")) continue;

    const block = cleaned.slice(openIndex + 1, closeIndex);
    const declarations = parseCssDeclarations(block);
    if (declarations.size === 0) continue;

    for (const selector of splitSelectorList(selectorText)) {
      rules.push({
        selector,
        declarations,
        specificity: getSelectorSpecificity(selector),
        order: order++,
      });
    }
  }

  if (parsedStylesheetCache.size >= PARSED_STYLESHEET_CACHE_MAX) {
    parsedStylesheetCache.clear();
  }
  parsedStylesheetCache.set(cssText, rules);
  return rules;
}

export function cleanCssValue(value: string | undefined): string | undefined {
  return value?.replace(/\s*!important\s*$/i, "").trim() || undefined;
}

export function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function splitSelectorList(selectorText: string): string[] {
  const selectors: string[] = [];
  let current = "";
  let quoteChar: '"' | "'" | null = null;
  let bracketDepth = 0;
  let parenDepth = 0;

  for (let index = 0; index < selectorText.length; index += 1) {
    const char = selectorText[index];
    if (!char) continue;

    if (quoteChar) {
      current += char;
      if (char === "\\" && index + 1 < selectorText.length) {
        current += selectorText[index + 1];
        index += 1;
        continue;
      }
      if (char === quoteChar) quoteChar = null;
      continue;
    }

    if (char === '"' || char === "'") {
      quoteChar = char;
      current += char;
      continue;
    }

    if (char === "[") bracketDepth += 1;
    if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if (char === "(") parenDepth += 1;
    if (char === ")") parenDepth = Math.max(0, parenDepth - 1);

    if (char === "," && bracketDepth === 0 && parenDepth === 0) {
      const selector = current.trim();
      if (selector) selectors.push(selector);
      current = "";
      continue;
    }

    current += char;
  }

  const trailing = current.trim();
  if (trailing) selectors.push(trailing);
  return selectors;
}

function findMatchingBrace(cssText: string, openIndex: number): number {
  let depth = 0;
  let quoteChar: '"' | "'" | null = null;

  for (let index = openIndex; index < cssText.length; index += 1) {
    const char = cssText[index];
    if (!char) continue;

    if (quoteChar) {
      if (char === "\\" && index + 1 < cssText.length) {
        index += 1;
        continue;
      }
      if (char === quoteChar) quoteChar = null;
      continue;
    }

    if (char === '"' || char === "'") {
      quoteChar = char;
      continue;
    }

    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }

  return -1;
}

function getSelectorSpecificity(selector: string): number {
  const idCount = (selector.match(/#[\w-]+/g) ?? []).length;
  const classCount = (selector.match(/\.[\w-]+/g) ?? []).length;
  const attrCount = (selector.match(/\[[^\]]+\]/g) ?? []).length;
  const pseudoClassCount = (selector.match(/:(?!:)[\w-]+/g) ?? []).length;
  const tagCount = selector
    .replace(/#[\w-]+/g, " ")
    .replace(/\.[\w-]+/g, " ")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/:{1,2}[\w-]+(?:\([^)]*\))?/g, " ")
    .split(/[\s>+~]+/)
    .filter((part) => /^[a-zA-Z][\w-]*$/.test(part)).length;

  return (
    idCount * 100 +
    (classCount + attrCount + pseudoClassCount) * 10 +
    tagCount
  );
}

export function parseCssRules(
  stylesheets: readonly BookStylesheet[],
  options: ParseCssRulesOptions = {},
): CssRule[] {
  const rules: CssRule[] = [];
  let order = 0;

  for (const stylesheet of stylesheets) {
    const sheetRules = parseSingleStylesheetRules(stylesheet.cssText);
    for (let i = 0; i < sheetRules.length; i++) {
      const rule = sheetRules[i]!;
      if (options.includeDeclarations?.(rule.declarations) === false) continue;
      rules.push({
        selector: rule.selector,
        declarations: rule.declarations,
        specificity: rule.specificity,
        order: order++,
      });
    }
  }

  return rules;
}

/**
 * Extracts the rightmost compound selector (past the last top-level combinator)
 * and classifies it into a key bucket (id, class, tag, or universal) so style
 * matching only tests rules that can possibly match an element.
 */
function extractRuleBucketKey(
  selector: string,
): { kind: "id" | "class" | "tag"; key: string } | null {
  // Escaped characters and XHTML namespace prefixes (e.g. `xhtml|p`) fall back
  // to the universal bucket so rules are never partially matched or missed.
  if (selector.includes("\\") || selector.includes("|")) {
    return null;
  }

  let bracketDepth = 0;
  let parenDepth = 0;
  let quoteChar: '"' | "'" | null = null;
  let compoundStart = 0;

  for (let i = 0; i < selector.length; i++) {
    if (selector.charCodeAt(i) > 0x7f) return null;
    const ch = selector[i]!;
    if (quoteChar) {
      if (ch === quoteChar) quoteChar = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth++;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (ch === "(") {
      parenDepth++;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (
      bracketDepth === 0 &&
      parenDepth === 0 &&
      (ch === " " ||
        ch === "\t" ||
        ch === "\n" ||
        ch === "\r" ||
        ch === ">" ||
        ch === "+" ||
        ch === "~")
    ) {
      compoundStart = i + 1;
    }
  }

  const rawCompound = selector.slice(compoundStart).trim();
  if (!rawCompound) return null;

  // Strip [...] and (...) segments before inspecting simple selectors so tokens
  // inside attribute values or :not(...) / :is(...) are never used as required keys.
  let topLevel = "";
  bracketDepth = 0;
  parenDepth = 0;
  quoteChar = null;
  for (let i = 0; i < rawCompound.length; i++) {
    const ch = rawCompound[i]!;
    if (quoteChar) {
      if (ch === quoteChar) quoteChar = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth++;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (ch === "(") {
      parenDepth++;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (bracketDepth === 0 && parenDepth === 0) {
      topLevel += ch;
    }
  }

  // Strip pseudo-classes / pseudo-elements from topLevel.
  const withoutPseudos = topLevel.replace(/:{1,2}[a-zA-Z_-][\w-]*/g, "");
  const idMatch = /#([a-zA-Z_-][\w-]*)/.exec(withoutPseudos);
  if (idMatch?.[1]) {
    return { kind: "id", key: idMatch[1].toLowerCase() };
  }
  const classMatch = /\.([a-zA-Z_-][\w-]*)/.exec(withoutPseudos);
  if (classMatch?.[1]) {
    return { kind: "class", key: classMatch[1].toLowerCase() };
  }
  const tagMatch = /^([a-zA-Z][\w-]*)/.exec(withoutPseudos);
  if (tagMatch?.[1]) {
    return { kind: "tag", key: tagMatch[1].toLowerCase() };
  }
  return null;
}

export function createCssRuleIndex(rules: readonly CssRule[]): CssRuleIndex {
  const byId = new Map<string, CssRule[]>();
  const byClass = new Map<string, CssRule[]>();
  const byTag = new Map<string, CssRule[]>();
  const universal: CssRule[] = [];

  const pushBucket = (map: Map<string, CssRule[]>, key: string, rule: CssRule) => {
    let bucket = map.get(key);
    if (!bucket) {
      bucket = [];
      map.set(key, bucket);
    }
    bucket.push(rule);
  };

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    const bucketKey = extractRuleBucketKey(rule.selector);
    if (!bucketKey) {
      universal.push(rule);
    } else if (bucketKey.kind === "id") {
      pushBucket(byId, bucketKey.key, rule);
    } else if (bucketKey.kind === "class") {
      pushBucket(byClass, bucketKey.key, rule);
    } else {
      pushBucket(byTag, bucketKey.key, rule);
    }
  }

  return { size: rules.length, byId, byClass, byTag, universal };
}

function matchesRule(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

function applyMatchedRule(
  rule: CssRule,
  chosen: Map<string, { value: string; specificity: number; order: number }>,
): void {
  for (const [property, value] of rule.declarations) {
    const current = chosen.get(property);
    if (
      current &&
      (current.specificity > rule.specificity ||
        (current.specificity === rule.specificity &&
          current.order > rule.order))
    ) {
      continue;
    }

    chosen.set(property, {
      value,
      specificity: rule.specificity,
      order: rule.order,
    });
  }
}

const EMPTY_CASCADED_STYLE: CascadedStyle = {
  declarations: new Map<string, string>(),
};

export function cascadeDeclarationsIndexed(
  element: Element,
  index: CssRuleIndex,
): CascadedStyle {
  if (index.size === 0) return EMPTY_CASCADED_STYLE;

  const chosen = new Map<
    string,
    { value: string; specificity: number; order: number }
  >();

  const testBucket = (bucket: readonly CssRule[] | undefined) => {
    if (!bucket) return;
    for (let i = 0; i < bucket.length; i++) {
      const rule = bucket[i]!;
      if (!matchesRule(element, rule.selector)) continue;
      applyMatchedRule(rule, chosen);
    }
  };

  testBucket(index.byTag.get(element.tagName.toLowerCase()));

  const id = element.getAttribute("id");
  if (id) {
    testBucket(index.byId.get(id.toLowerCase()));
  }

  const classAttr = element.getAttribute("class");
  if (classAttr && index.byClass.size > 0) {
    const seen = new Set<string>();
    const classes = classAttr.trim().split(/\s+/);
    for (let i = 0; i < classes.length; i++) {
      const cls = classes[i]!.toLowerCase();
      if (!cls || seen.has(cls)) continue;
      seen.add(cls);
      testBucket(index.byClass.get(cls));
    }
  }

  testBucket(index.universal);

  if (chosen.size === 0) return EMPTY_CASCADED_STYLE;

  const declarations = new Map<string, string>();
  for (const [property, entry] of chosen) {
    declarations.set(property, entry.value);
  }
  return { declarations };
}

export function cascadeDeclarations(
  element: Element,
  rules: readonly CssRule[],
): CascadedStyle {
  const chosen = new Map<
    string,
    { value: string; specificity: number; order: number }
  >();

  for (const rule of rules) {
    if (!matchesRule(element, rule.selector)) continue;
    applyMatchedRule(rule, chosen);
  }

  const declarations = new Map<string, string>();
  for (const [property, entry] of chosen) {
    declarations.set(property, entry.value);
  }
  return { declarations };
}

export function getElementPath(element: Element): Element[] {
  const path: Element[] = [];
  let current: Element | null = element;

  while (current) {
    path.unshift(current);
    if (current.tagName.toLowerCase() === "body") break;
    current = current.parentElement;
  }

  return path;
}
