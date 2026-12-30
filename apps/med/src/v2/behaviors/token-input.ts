/**
 * Headless hybrid Token Input behavior inspired by ui-sdk.dev's TokenInput.
 *
 * Value is an ordered sequence of plain text fragments and atomic typed tokens
 * (`file`, `branch`, `note`, `review`, `comment`, `command`), with inline trigger
 * detection (`@`, `#`, `/`), idempotent trigger toggling, single-press Backspace
 * deletion, unified Cmd+A select-all across tokens + text, and full Cmd+Z / Cmd+Shift+Z undo/redo.
 */

import { encodeInlineQuote } from "@/v2/behaviors/reply-quote";

export type PromptTokenKind =
  | "quote"
  | "file"
  | "branch"
  | "note"
  | "review"
  | "comment"
  | "command";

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

export interface TokenInputSnapshot {
  readonly segments: readonly TokenSegment[];
  readonly draftText: string;
}

type DraftEditKind = "insert" | "delete" | null;

export interface TokenInputState {
  readonly segments: readonly TokenSegment[];
  /** Current trailing/active text being edited after the last token. */
  readonly draftText: string;
  readonly trigger: ActiveTrigger | null;
  readonly highlightedIndex: number;
  /** True when Cmd+A / Ctrl+A has selected all tokens and text together. */
  readonly allSelected: boolean;
  readonly nextTokenSeq: number;
  readonly past: readonly TokenInputSnapshot[];
  readonly future: readonly TokenInputSnapshot[];
  readonly lastEditKind: DraftEditKind;
}

export type TokenInputAction =
  | { type: "set-draft"; text: string; caret?: number; commitHistory?: boolean }
  | { type: "toggle-trigger"; char: TriggerChar }
  | { type: "insert-token"; option: TriggerOption; fromTrigger?: boolean }
  | { type: "remove-token"; id: string }
  | { type: "backspace-at-start" }
  | { type: "select-all" }
  | { type: "clear-selection" }
  | { type: "replace-all"; text: string }
  | { type: "move-highlight"; delta: -1 | 1; optionCount: number }
  | { type: "dismiss-trigger" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear"; resetHistory?: boolean };

const MAX_HISTORY = 100;

function snapshotOf(state: Pick<TokenInputState, "segments" | "draftText">): TokenInputSnapshot {
  return {
    segments: state.segments,
    draftText: state.draftText,
  };
}

function sameSnapshot(a: TokenInputSnapshot, b: TokenInputSnapshot): boolean {
  if (a.draftText !== b.draftText || a.segments.length !== b.segments.length) return false;
  for (let i = 0; i < a.segments.length; i++) {
    const sa = a.segments[i]!;
    const sb = b.segments[i]!;
    if (sa.type !== sb.type) return false;
    if (sa.type === "text" && sb.type === "text" && sa.text !== sb.text) return false;
    if (sa.type === "token" && sb.type === "token" && sa.token.id !== sb.token.id) return false;
  }
  return true;
}

function pushPast(
  past: readonly TokenInputSnapshot[],
  entry: TokenInputSnapshot,
): readonly TokenInputSnapshot[] {
  const prev = past[past.length - 1];
  if (prev && sameSnapshot(prev, entry)) return past;
  const next = [...past, entry];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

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
    allSelected: false,
    nextTokenSeq: initialTokens.length + 1,
    past: [],
    future: [],
    lastEditKind: null,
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
      // A quote belongs in the prompt, in place, not in the attachments.
      if (segment.token.kind === "quote") {
        parts.push(encodeInlineQuote(segment.token.value));
        continue;
      }
      tokens.push(segment.token);
      const prefix =
        segment.token.kind === "branch" ? "#" : segment.token.kind === "command" ? "/" : "@";
      parts.push(`${prefix}${segment.token.value}`);
    } else if (segment.text) {
      parts.push(segment.text);
    }
  }
  if (state.draftText) parts.push(state.draftText);
  // An inserted reference normally gets a space. Respect explicit breaks
  // and indentation on either side, including a pasted list or code block.
  let text = "";
  for (const part of parts) {
    if (text && !/\s$/.test(text) && !/^\s/.test(part)) text += " ";
    text += part;
  }
  return {
    text: text.trim(),
    tokens,
  };
}

export function tokenInputReducer(
  state: TokenInputState,
  action: TokenInputAction,
): TokenInputState {
  switch (action.type) {
    case "set-draft": {
      const caret = action.caret ?? action.text.length;
      if (action.text === state.draftText) {
        const trigger = detectTrigger(action.text, caret);
        if (trigger === state.trigger && !state.allSelected) return state;
        return { ...state, trigger, allSelected: false };
      }
      const delta = action.text.length - state.draftText.length;
      const editKind: DraftEditKind = delta > 0 ? "insert" : delta < 0 ? "delete" : null;
      const insertedChar = delta === 1 && caret > 0 ? (action.text[caret - 1] ?? "") : "";
      const boundary =
        action.commitHistory === true ||
        delta === 0 ||
        state.lastEditKind !== editKind ||
        Math.abs(delta) > 1 ||
        insertedChar === "\n" ||
        insertedChar === " " ||
        insertedChar === "@" ||
        insertedChar === "#" ||
        insertedChar === "/";
      const past = boundary ? pushPast(state.past, snapshotOf(state)) : state.past;
      const trigger = detectTrigger(action.text, caret);
      return {
        ...state,
        draftText: action.text,
        trigger,
        highlightedIndex: 0,
        allSelected: false,
        past,
        future: [],
        lastEditKind: editKind,
      };
    }

    case "select-all": {
      if (state.segments.length === 0 && state.draftText.length === 0) return state;
      return {
        ...state,
        allSelected: true,
        trigger: null,
        highlightedIndex: 0,
      };
    }

    case "clear-selection": {
      if (!state.allSelected) return state;
      return { ...state, allSelected: false };
    }

    case "replace-all": {
      const empty = state.segments.length === 0 && state.draftText.length === 0;
      const past = empty ? state.past : pushPast(state.past, snapshotOf(state));
      const trigger = detectTrigger(action.text);
      return {
        ...state,
        segments: [],
        draftText: action.text,
        trigger,
        highlightedIndex: 0,
        allSelected: false,
        past,
        future: [],
        lastEditKind: action.text ? "insert" : null,
      };
    }

    case "toggle-trigger": {
      const { char } = action;
      if (state.trigger) {
        if (state.trigger.char === char) {
          if (state.trigger.query.length === 0) {
            const before = state.draftText.slice(0, state.trigger.startOffset);
            const after = state.draftText.slice(state.trigger.startOffset + 1);
            return {
              ...state,
              draftText: `${before}${after}`,
              trigger: null,
              highlightedIndex: 0,
              allSelected: false,
              past: pushPast(state.past, snapshotOf(state)),
              future: [],
              lastEditKind: null,
            };
          }
          return { ...state, trigger: null, highlightedIndex: 0, allSelected: false };
        }
        if (state.trigger.query.length === 0) {
          const before = state.draftText.slice(0, state.trigger.startOffset);
          const after = state.draftText.slice(state.trigger.startOffset + 1);
          return {
            ...state,
            draftText: `${before}${char}${after}`,
            trigger: { char, query: "", startOffset: state.trigger.startOffset },
            highlightedIndex: 0,
            allSelected: false,
            past: pushPast(state.past, snapshotOf(state)),
            future: [],
            lastEditKind: null,
          };
        }
      }

      const dangling = /(^|\s)([@#/])$/.exec(state.draftText);
      if (dangling) {
        const startOffset = state.draftText.length - 1;
        const existingChar = dangling[2] as TriggerChar;
        const nextDraft =
          existingChar === char
            ? state.draftText
            : `${state.draftText.slice(0, startOffset)}${char}`;
        const changed = nextDraft !== state.draftText;
        return {
          ...state,
          draftText: nextDraft,
          trigger: { char, query: "", startOffset },
          highlightedIndex: 0,
          allSelected: false,
          past: changed ? pushPast(state.past, snapshotOf(state)) : state.past,
          future: changed ? [] : state.future,
          lastEditKind: changed ? null : state.lastEditKind,
        };
      }

      const needsSpace = state.draftText.length > 0 && !/\s$/.test(state.draftText);
      const prefix = needsSpace ? `${state.draftText} ` : state.draftText;
      const startOffset = prefix.length;
      return {
        ...state,
        draftText: `${prefix}${char}`,
        trigger: { char, query: "", startOffset },
        highlightedIndex: 0,
        allSelected: false,
        past: pushPast(state.past, snapshotOf(state)),
        future: [],
        lastEditKind: null,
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
      const preInsertDraft =
        action.fromTrigger && state.trigger && state.trigger.query.length === 0
          ? state.draftText.slice(0, state.trigger.startOffset) +
            state.draftText.slice(state.trigger.startOffset + 1)
          : state.draftText;
      const past = pushPast(state.past, {
        segments: state.segments,
        draftText: preInsertDraft,
      });

      if (action.fromTrigger && state.trigger) {
        const prefix = state.draftText.slice(0, state.trigger.startOffset).replace(/[ \t]+$/, "");
        const suffix = state.draftText
          .slice(state.trigger.startOffset + 1 + state.trigger.query.length)
          .replace(/^[ \t]+/, "");
        if (prefix) segments.push({ type: "text", text: prefix });
        segments.push({ type: "token", token });
        nextDraft = suffix;
      } else {
        const prefix = state.draftText.replace(/[ \t]+$/, "");
        if (prefix) segments.push({ type: "text", text: prefix });
        segments.push({ type: "token", token });
        nextDraft = "";
      }
      return {
        ...state,
        segments,
        draftText: nextDraft,
        trigger: null,
        highlightedIndex: 0,
        allSelected: false,
        nextTokenSeq: state.nextTokenSeq + 1,
        past,
        future: [],
        lastEditKind: null,
      };
    }

    case "remove-token": {
      const nextSegments = state.segments.filter(
        (segment) => !(segment.type === "token" && segment.token.id === action.id),
      );
      if (nextSegments.length === state.segments.length) return state;
      return {
        ...state,
        segments: nextSegments,
        allSelected: false,
        past: pushPast(state.past, snapshotOf(state)),
        future: [],
        lastEditKind: null,
      };
    }

    case "backspace-at-start": {
      if (state.allSelected) {
        return {
          ...state,
          segments: [],
          draftText: "",
          trigger: null,
          highlightedIndex: 0,
          allSelected: false,
          past: pushPast(state.past, snapshotOf(state)),
          future: [],
          lastEditKind: null,
        };
      }
      if (state.segments.length === 0) return state;
      const last = state.segments[state.segments.length - 1]!;
      if (last.type === "text") {
        // Pull the previous text fragment back into the editor cleanly.
        const merged =
          state.draftText.length > 0 ? `${last.text}${state.draftText}` : last.text.slice(0, -1);
        return {
          ...state,
          segments: state.segments.slice(0, -1),
          draftText: merged,
          allSelected: false,
          past: pushPast(state.past, snapshotOf(state)),
          future: [],
          lastEditKind: "delete",
        };
      }
      // Single-press immediate token deletion (works even before non-empty draftText; undoable via Cmd+Z).
      return {
        ...state,
        segments: state.segments.slice(0, -1),
        allSelected: false,
        past: pushPast(state.past, snapshotOf(state)),
        future: [],
        lastEditKind: null,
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

    case "undo": {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1]!;
      const past = state.past.slice(0, -1);
      const future = [snapshotOf(state), ...state.future].slice(0, MAX_HISTORY);
      return {
        ...state,
        segments: previous.segments,
        draftText: previous.draftText,
        trigger: null,
        highlightedIndex: 0,
        allSelected: false,
        past,
        future,
        lastEditKind: null,
      };
    }

    case "redo": {
      if (state.future.length === 0) return state;
      const next = state.future[0]!;
      const future = state.future.slice(1);
      const past = pushPast(state.past, snapshotOf(state));
      return {
        ...state,
        segments: next.segments,
        draftText: next.draftText,
        trigger: null,
        highlightedIndex: 0,
        allSelected: false,
        past,
        future,
        lastEditKind: null,
      };
    }

    case "clear": {
      const empty = state.segments.length === 0 && state.draftText.length === 0;
      const past = action.resetHistory
        ? []
        : empty
          ? state.past
          : pushPast(state.past, snapshotOf(state));
      return {
        segments: [],
        draftText: "",
        trigger: null,
        highlightedIndex: 0,
        allSelected: false,
        nextTokenSeq: state.nextTokenSeq,
        past,
        future: action.resetHistory || !empty ? [] : state.future,
        lastEditKind: null,
      };
    }
  }
}
