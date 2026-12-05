import { useMemo, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import {
  filterTriggerOptions,
  serializeTokenInput,
  type PromptToken,
  type TokenInputAction,
  type TokenInputState,
  type TriggerChar,
  type TriggerOption,
} from "../behaviors/token-input";
import { V2Icon, type V2IconName } from "../theme/icons";

const TOKEN_ICON: Record<PromptToken["kind"], V2IconName> = {
  file: "files",
  branch: "branch",
  note: "note",
  review: "review",
  comment: "comments",
  command: "command",
};

interface TokenInputProps {
  state: TokenInputState;
  dispatch: (action: TokenInputAction) => void;
  options: readonly TriggerOption[];
  placeholder?: string;
  streaming?: boolean;
  modelLabel?: string;
  onSubmit?: (payload: { text: string; tokens: readonly PromptToken[] }) => void;
  onStop?: () => void;
}

export function TokenInput({
  state,
  dispatch,
  options,
  placeholder = "Ask anything…  @ file or note  # branch  / command",
  streaming = false,
  modelLabel = "Claude Opus",
  onSubmit,
  onStop,
}: TokenInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const filtered = useMemo(
    () => filterTriggerOptions(state.trigger, options),
    [state.trigger, options],
  );
  const menuOpen = Boolean(state.trigger) && filtered.length > 0;
  const serialized = useMemo(() => serializeTokenInput(state), [state]);
  const canSend = serialized.text.length > 0 || serialized.tokens.length > 0;

  const commitSend = () => {
    if (!canSend || streaming) return;
    onSubmit?.(serialized);
    dispatch({ type: "clear", resetHistory: true });
  };

  const handleGlobalShortcut = (event: KeyboardEvent<HTMLElement>): boolean => {
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey) return false;
    const key = event.key.toLowerCase();
    if (key === "z") {
      event.preventDefault();
      dispatch({ type: event.shiftKey ? "redo" : "undo" });
      if (state.allSelected && inputRef.current) {
        const len = inputRef.current.value.length;
        inputRef.current.setSelectionRange(len, len);
      }
      return true;
    }
    if (key === "y" && event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      dispatch({ type: "redo" });
      return true;
    }
    if (key === "a" && !event.shiftKey) {
      if (state.segments.length > 0) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        dispatch({ type: "select-all" });
        return true;
      }
      return false;
    }
    return false;
  };

  const handleCopy = (event: ClipboardEvent<HTMLElement>) => {
    if (!state.allSelected) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", serialized.text);
  };

  const handleCut = (event: ClipboardEvent<HTMLElement>) => {
    if (!state.allSelected) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", serialized.text);
    dispatch({ type: "replace-all", text: "" });
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    if (!state.allSelected) return;
    event.preventDefault();
    const pasted = event.clipboardData.getData("text/plain");
    dispatch({ type: "replace-all", text: pasted });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (handleGlobalShortcut(event)) return;

    if (state.allSelected) {
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        dispatch({ type: "replace-all", text: "" });
        return;
      }
      if (
        event.key === "Escape" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        if (event.key === "Escape" && inputRef.current) {
          const len = inputRef.current.value.length;
          inputRef.current.setSelectionRange(len, len);
        }
        dispatch({ type: "clear-selection" });
        return;
      }
      // Printable character replaces the entire selection even when identical to old draftText.
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1) {
        event.preventDefault();
        dispatch({ type: "replace-all", text: event.key });
        return;
      }
    }

    if (menuOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        dispatch({ type: "move-highlight", delta: 1, optionCount: filtered.length });
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        dispatch({ type: "move-highlight", delta: -1, optionCount: filtered.length });
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const chosen = filtered[state.highlightedIndex] ?? filtered[0];
        if (chosen) dispatch({ type: "insert-token", option: chosen, fromTrigger: true });
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        dispatch({ type: "dismiss-trigger" });
        return;
      }
    }

    if (
      event.key === "Backspace" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0 &&
      state.segments.length > 0
    ) {
      event.preventDefault();
      dispatch({ type: "backspace-at-start" });
      return;
    }
    // Escape intentionally NEVER stops a running agent — explicit Stop button required.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      commitSend();
    }
  };

  const toggleTrigger = (char: TriggerChar) => {
    dispatch({ type: "toggle-trigger", char });
    inputRef.current?.focus();
  };

  return (
    <div
      role="group"
      aria-label="Prompt composer"
      data-slot="token-input"
      data-all-selected={state.allSelected ? "true" : "false"}
      className="v2-composer-card"
      onCopy={handleCopy}
      onCut={handleCut}
      onKeyDown={(event) => {
        if (event.target !== inputRef.current) {
          handleGlobalShortcut(event);
        }
      }}
    >
      {/* Floating TriggerMenu directly above the composer */}
      {menuOpen && (
        <div
          role="listbox"
          aria-label="Insert reference token"
          data-slot="trigger-menu"
          style={{
            position: "absolute",
            left: 10,
            right: 10,
            bottom: "calc(100% + 8px)",
            zIndex: 30,
            maxHeight: 224,
            overflowY: "auto",
            padding: 5,
            borderRadius: 12,
            background: "var(--v2-menu)",
            boxShadow: "var(--v2-shadow-pop)",
          }}
        >
          <div
            style={{
              padding: "4px 8px 5px",
              fontSize: 11,
              color: "var(--v2-faint)",
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span>
              {state.trigger?.char === "@"
                ? "Files, Notes & Reviews"
                : state.trigger?.char === "#"
                  ? "Branches"
                  : "Commands"}
            </span>
            <span>Enter or Tab</span>
          </div>
          {filtered.map((option, index) => {
            const active = index === state.highlightedIndex;
            return (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={active}
                data-highlighted={active ? "true" : "false"}
                onMouseDown={(event) => {
                  event.preventDefault();
                  dispatch({ type: "insert-token", option, fromTrigger: true });
                  inputRef.current?.focus();
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  height: 30,
                  padding: "0 8px",
                  border: 0,
                  borderRadius: 7,
                  background: active ? "var(--v2-fill-strong)" : "transparent",
                  color: "var(--v2-text)",
                  fontFamily: "var(--v2-font-ui)",
                  fontSize: 12.5,
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <V2Icon
                  name={TOKEN_ICON[option.kind]}
                  size={13}
                  style={{ color: "var(--v2-muted)" }}
                />
                <span style={{ fontWeight: 480 }}>{option.label}</span>
                {option.meta && (
                  <span
                    className="v2-mono"
                    style={{
                      marginLeft: "auto",
                      fontSize: 11,
                      color: "var(--v2-faint)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {option.meta}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Hybrid token chips + text buffer */}
      <div
        role="presentation"
        onMouseDown={(event) => {
          if (state.allSelected) dispatch({ type: "clear-selection" });
          if (event.target === event.currentTarget) {
            event.preventDefault();
            inputRef.current?.focus();
          }
        }}
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 6,
          padding: "13px 15px 8px",
          minHeight: 50,
          cursor: "text",
        }}
      >
        {state.segments.map((segment, index) => {
          if (segment.type === "text") {
            return (
              <span
                key={`txt:${index}`}
                style={{
                  fontSize: 13.5,
                  lineHeight: 1.5,
                  borderRadius: 3,
                  background: state.allSelected ? "var(--v2-accent-soft)" : undefined,
                }}
              >
                {segment.text}
              </span>
            );
          }
          const { token } = segment;
          return (
            <span
              key={token.id}
              data-slot="token-chip"
              data-kind={token.kind}
              data-selected={state.allSelected ? "true" : "false"}
              className="v2-token-chip"
            >
              <span className="v2-token-icon">
                <V2Icon name={TOKEN_ICON[token.kind]} size={12} />
              </span>
              <span>{token.label}</span>
              <button
                type="button"
                aria-label={`Remove ${token.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  dispatch({ type: "remove-token", id: token.id });
                  inputRef.current?.focus();
                }}
                style={{
                  display: "inline-flex",
                  border: 0,
                  padding: 0,
                  marginLeft: 1,
                  background: "transparent",
                  color: "var(--v2-faint)",
                  cursor: "pointer",
                }}
              >
                <V2Icon name="x" size={11} />
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          type="text"
          value={state.draftText}
          onChange={(event) => {
            if (state.allSelected) {
              dispatch({ type: "replace-all", text: event.target.value });
            } else {
              dispatch({
                type: "set-draft",
                text: event.target.value,
                caret: event.target.selectionStart ?? event.target.value.length,
              });
            }
          }}
          onPaste={handlePaste}
          onBlur={() => {
            if (state.allSelected) dispatch({ type: "clear-selection" });
          }}
          onKeyDown={handleKeyDown}
          placeholder={state.segments.length === 0 ? placeholder : "Continue typing…"}
          aria-label="Prompt input with tokens"
          style={{
            flex: "1 1 160px",
            minWidth: 120,
            border: 0,
            background: "transparent",
            color: "var(--v2-text)",
            fontFamily: "var(--v2-font-ui)",
            fontSize: 13.5,
            lineHeight: 1.5,
            outline: "none",
          }}
        />
      </div>

      {/* Quiet bottom bar matching SessionComposer.tsx */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "4px 10px 9px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
          {(
            [
              { char: "@", label: "Attach", title: "Attach file, note, or review (@)" },
              { char: "#", label: "Branch", title: "Reference branch (#)" },
              { char: "/", label: "Command", title: "Run command (/)" },
            ] as const
          ).map((item) => {
            const active = state.trigger?.char === item.char;
            return (
              <button
                key={item.char}
                type="button"
                className="v2-btn v2-btn-ghost v2-btn-pill"
                data-trigger-btn={item.char}
                data-active={active ? "true" : "false"}
                title={item.title}
                style={{
                  height: 28,
                  padding: "0 9px",
                  fontSize: 12,
                  background: active ? "var(--v2-fill-strong)" : undefined,
                  color: active ? "var(--v2-text)" : "var(--v2-muted)",
                }}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  toggleTrigger(item.char);
                }}
              >
                <span className="v2-mono" style={{ fontSize: 11.5, color: "var(--v2-faint)" }}>
                  {item.char}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, color: "var(--v2-faint)" }}>{modelLabel}</span>
          {streaming ? (
            <button
              type="button"
              className="v2-btn v2-btn-danger v2-btn-pill"
              data-slot="stop-agent-btn"
              onClick={onStop}
              aria-label="Stop running agent"
              style={{ height: 30, padding: "0 11px", fontSize: 12 }}
            >
              <V2Icon name="stop" size={12} />
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="v2-btn v2-btn-primary"
              data-slot="send-btn"
              disabled={!canSend}
              onClick={commitSend}
              aria-label="Send message"
              style={{
                width: 30,
                height: 30,
                padding: 0,
                borderRadius: 999,
              }}
            >
              <V2Icon name="arrow-up" size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
