import { useMemo, useRef, type KeyboardEvent } from "react";
import {
  filterTriggerOptions,
  serializeTokenInput,
  type PromptToken,
  type TokenInputAction,
  type TokenInputState,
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
  placeholder = "Ask agent… Type @ for files/notes, # for branch, / for command",
  streaming = false,
  modelLabel = "Claude Opus · High",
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
    dispatch({ type: "clear" });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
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
      event.currentTarget.selectionEnd === 0
    ) {
      if (state.draftText.length === 0 && state.segments.length > 0) {
        event.preventDefault();
        dispatch({ type: "backspace-at-start" });
      }
      return;
    }
    // Escape intentionally NEVER stops a running agent — explicit Stop button required.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      commitSend();
    }
  };

  return (
    <div
      data-slot="token-input"
      style={{
        position: "relative",
        borderRadius: "var(--v2-radius-lg)",
        border: "1px solid var(--v2-line-strong)",
        background: "var(--v2-raised)",
        boxShadow: "var(--v2-shadow-card)",
      }}
    >
      {/* Inline TriggerMenu positioned directly above the editor */}
      {menuOpen && (
        <div
          role="listbox"
          aria-label="Insert reference token"
          data-slot="trigger-menu"
          style={{
            position: "absolute",
            left: 8,
            right: 8,
            bottom: "calc(100% + 6px)",
            zIndex: 30,
            maxHeight: 220,
            overflowY: "auto",
            padding: 4,
            borderRadius: "var(--v2-radius-md)",
            background: "var(--v2-raised)",
            boxShadow: "var(--v2-shadow-pop)",
          }}
        >
          <div
            style={{
              padding: "4px 8px",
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
            <span>Enter / Tab to insert</span>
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
                  padding: "6px 8px",
                  border: 0,
                  borderRadius: "var(--v2-radius-sm)",
                  background: active ? "var(--v2-selected)" : "transparent",
                  color: "var(--v2-text)",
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
                <span style={{ fontWeight: 500 }}>{option.label}</span>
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

      {/* Hybrid segment + editor surface */}
      <div
        role="presentation"
        onMouseDown={(event) => {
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
          padding: "10px 12px 6px",
          minHeight: 48,
          cursor: "text",
        }}
      >
        {state.segments.map((segment, index) => {
          if (segment.type === "text") {
            return (
              <span key={`txt:${index}`} style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                {segment.text}
              </span>
            );
          }
          const { token } = segment;
          const selected = state.selectedTokenId === token.id;
          return (
            <span
              key={token.id}
              data-slot="token-chip"
              data-kind={token.kind}
              data-selected={selected ? "true" : "false"}
              className="v2-token-chip"
            >
              <V2Icon name={TOKEN_ICON[token.kind]} size={12} />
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
                  marginLeft: 2,
                  background: "transparent",
                  color: "inherit",
                  opacity: 0.7,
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
          onChange={(event) =>
            dispatch({
              type: "set-draft",
              text: event.target.value,
              caret: event.target.selectionStart ?? event.target.value.length,
            })
          }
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

      {/* Footer toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "6px 10px 8px",
          borderTop: "1px solid var(--v2-line)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span
            className="v2-pill"
            style={{
              background: "var(--v2-panel)",
              border: "1px solid var(--v2-line)",
              color: "var(--v2-muted)",
            }}
          >
            <V2Icon name="sparkle" size={11} />
            {modelLabel}
          </span>
          {(["@", "#", "/"] as const).map((char) => (
            <button
              key={char}
              type="button"
              className="v2-btn v2-btn-ghost"
              style={{ height: 22, padding: "0 6px", fontSize: 11.5 }}
              onClick={() => {
                const next =
                  state.draftText.endsWith(" ") || !state.draftText
                    ? `${state.draftText}${char}`
                    : `${state.draftText} ${char}`;
                dispatch({ type: "set-draft", text: next, caret: next.length });
                inputRef.current?.focus();
              }}
            >
              <span className="v2-mono">{char}</span>
              <span>{char === "@" ? "Attach" : char === "#" ? "Branch" : "Cmd"}</span>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {streaming ? (
            <button
              type="button"
              className="v2-btn v2-btn-danger"
              onClick={onStop}
              aria-label="Stop agent"
              title="Stop agent (Escape does not stop)"
            >
              <V2Icon name="stop" size={12} />
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="v2-btn v2-btn-primary"
              disabled={!canSend}
              onClick={commitSend}
              aria-label="Send message"
            >
              <V2Icon name="send" size={12} />
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
