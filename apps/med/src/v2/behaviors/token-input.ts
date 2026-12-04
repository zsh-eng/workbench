/**
 * Headless hybrid Token Input behavior inspired by ui-sdk.dev's TokenInput.
 *
 * Value is an ordered sequence of plain text fragments and atomic typed tokens
 * (`file`, `branch`, `note`, `review`, `comment`, `command`), with inline trigger
 * detection (`@`, `#`, `/`), keyboard menu navigation, and atomic backspace deletion.
 */

export type PromptTokenKind = "file" | "branch" | "note" | "review" | "comment" | "command";

export interface PromptToken {
  readonly id: string;
  readonly kind: PromptTokenKind;
  readonly value: string;
  readonly label: string;
  readonly meta?: string;
}

export type TokenSegment =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "token"; readonly token: PromptToken };

export type TriggerChar = "@" | "#" | "/";

export interface TriggerOption {
  readonly id: string;
  readonly kind: PromptTokenKind;
  readonly value: string;
  readonly label: string;
  readonly meta?: string;
}

export interface ActiveTrigger {
  readonly char: TriggerChar;
  readonly query: string;
  /** Index inside the active text buffer where the trigger character starts. */
  readonly startOffset: number;
}

export interface TokenInputState {
  readonly segments: readonly TokenSegment[];
  /** Current trailing/active text being edited after the last token (or selected slot). */
  readonly draftText: string;
  readonly trigger: ActiveTrigger | null;
  readonly highlightedIndex: number;
  readonly selectedTokenId: string | null;
  readonly nextTokenSeq: number;
}

export type TokenInputAction =
  | { type: "set-draft"; text: string; caret?: number }
  | { type: "insert-token"; option: TriggerOption; fromTrigger?: boolean }
  | { type: "remove-token"; id: string }
  | { type: "backspace-at-start" }
  | { type: "move-highlight"; delta: -1 | 1; optionCount: number }
  | { type: "dismiss-trigger" }
  | { type: "clear" };

export function detectTrigger(text: string, caret = text.length): ActiveTrigger | null {
  const before = text.slice(0, caret);
  // Allow "/" inside @file/path and #feat/branch queries; only disallow whitespace and "@" / "#".
  const match = /(^|\s)([@#/])([^\s@#]*)$/.exec(before);
  if (!match) return null;
  const char = match[2] as TriggerChar;
  const query = match[3] ?? "";
  if (char === "/" && query.includes("/")) return null;
  const startOffset = before.length - query.length - 1;
  return { char, query, startOffset };
}

export function filterTriggerOptions(
  trigger: ActiveTrigger | null,
  catalog: readonly TriggerOption[],
): readonly TriggerOption[] {
  if (!trigger) return [];
  const allowedKinds: Record<TriggerChar, readonly PromptTokenKind[]> = {
    "@": ["file", "note", "review", "comment"],
    "#": ["branch"],
    "/": ["command"],
  };
  const kinds = allowedKinds[trigger.char];
  const q = trigger.query.trim().toLowerCase();
  return catalog.filter((option) => {
    if (!kinds.includes(option.kind)) return false;
    if (!q) return true;
    return (
      option.label.toLowerCase().includes(q) ||
      option.value.toLowerCase().includes(q) ||
      (option.meta?.toLowerCase().includes(q) ?? false)
    );
  });
}

export function createTokenInputState(
  initialTokens: readonly PromptToken[] = [],
  draftText = "",
): TokenInputState {
  return {
    segments: initialTokens.map((token) => ({ type: "token", token })),
    draftText,
    trigger: detectTrigger(draftText),
    highlightedIndex: 0,
    selectedTokenId: null,
    nextTokenSeq: initialTokens.length + 1,
  };
}

export function serializeTokenInput(state: TokenInputState): {
  text: string;
  tokens: readonly PromptToken[];
} {
  const tokens: PromptToken[] = [];
  const parts: string[] = [];
  for (const segment of state.segments) {
    if (segment.type === "token") {
      tokens.push(segment.token);
      const prefix =
        segment.token.kind === "branch" ? "#" : segment.token.kind === "command" ? "/" : "@";
      parts.push(`${prefix}${segment.token.value}`);
    } else if (segment.text) {
      parts.push(segment.text);
    }
  }
  if (state.draftText) parts.push(state.draftText);
  return {
    text: parts
      .join(" ")
      .replace(/[ \t]{2,}/g, " ")
      .trim(),
    tokens,
  };
}

export function tokenInputReducer(
  state: TokenInputState,
  action: TokenInputAction,
): TokenInputState {
  switch (action.type) {
    case "set-draft": {
      const trigger = detectTrigger(action.text, action.caret ?? action.text.length);
      return {
        ...state,
        draftText: action.text,
        trigger,
        highlightedIndex: 0,
        selectedTokenId: null,
      };
    }
    case "insert-token": {
      const token: PromptToken = {
        id: `${action.option.kind}:${action.option.id}:${state.nextTokenSeq}`,
        kind: action.option.kind,
        value: action.option.value,
        label: action.option.label,
        meta: action.option.meta,
      };
      const segments = [...state.segments];
      let nextDraft = state.draftText;
      if (action.fromTrigger && state.trigger) {
        const prefix = state.draftText.slice(0, state.trigger.startOffset).trimEnd();
        const suffix = state.draftText
          .slice(state.trigger.startOffset + 1 + state.trigger.query.length)
          .trimStart();
        if (prefix) segments.push({ type: "text", text: prefix });
        segments.push({ type: "token", token });
        nextDraft = suffix;
      } else {
        if (state.draftText.trim()) segments.push({ type: "text", text: state.draftText.trim() });
        segments.push({ type: "token", token });
        nextDraft = "";
      }
      return {
        ...state,
        segments,
        draftText: nextDraft,
        trigger: null,
        highlightedIndex: 0,
        selectedTokenId: null,
        nextTokenSeq: state.nextTokenSeq + 1,
      };
    }
    case "remove-token":
      return {
        ...state,
        segments: state.segments.filter(
          (segment) => !(segment.type === "token" && segment.token.id === action.id),
        ),
        selectedTokenId: state.selectedTokenId === action.id ? null : state.selectedTokenId,
      };
    case "backspace-at-start": {
      if (state.draftText.length > 0 || state.segments.length === 0) return state;
      const last = state.segments[state.segments.length - 1]!;
      if (last.type === "text") {
        return {
          ...state,
          segments: state.segments.slice(0, -1),
          draftText: last.text,
          selectedTokenId: null,
        };
      }
      // Two-step atomic backspace: first press highlights token, second removes it.
      if (state.selectedTokenId !== last.token.id) {
        return { ...state, selectedTokenId: last.token.id };
      }
      return {
        ...state,
        segments: state.segments.slice(0, -1),
        selectedTokenId: null,
      };
    }
    case "move-highlight": {
      if (action.optionCount <= 0) return state;
      const next =
        (state.highlightedIndex + action.delta + action.optionCount) % action.optionCount;
      return { ...state, highlightedIndex: next };
    }
    case "dismiss-trigger":
      return { ...state, trigger: null, highlightedIndex: 0 };
    case "clear":
      return {
        segments: [],
        draftText: "",
        trigger: null,
        highlightedIndex: 0,
        selectedTokenId: null,
        nextTokenSeq: state.nextTokenSeq,
      };
  }
}
