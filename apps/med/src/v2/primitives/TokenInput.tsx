import { LoadingText } from "@/v2/primitives/LoadingText";
import { SendOptions, type FollowUps } from "@/v2/primitives/FollowUps";
import { AddImages, Pictures } from "@/v2/primitives/PromptImages";
import { usePromptImages, type DraftPictures } from "@/v2/effects/use-prompt-images";
import { primaryKey } from "@/v2/theme/keys";
import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import {
  useState,
  useSyncExternalStore,
  useMemo,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  filterTriggerOptions,
  serializeTokenInput,
  type PromptToken,
  type TokenInputAction,
  type TokenInputState,
  type TriggerOption,
} from "@/v2/behaviors/token-input";
import type { ReplyBox, SendReply } from "@/v2/behaviors/reply-box";
import { tooltip } from "@/v2/primitives/Tooltip";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { ease, font, radius, tokens } from "@/v2/theme/tokens.stylex";

const TOKEN_ICON: Record<PromptToken["kind"], V2IconName> = {
  quote: "reply",
  file: "files",
  branch: "branch",
  note: "note",
  review: "review",
  comment: "comments",
  command: "command",
};

export interface AgentTools {
  external?: boolean;
  controls: ReactNode;
  problem?: ReactNode;
  pending?: string;
  cycle?: () => void;
  follow?: FollowUps;
  awaitingAnswer?: boolean;
  optionsOpen?: boolean;
  onOptionsOpenChange?: (show: boolean) => void;
}
interface TokenInputProps {
  agentTools?: AgentTools;
  state: TokenInputState;
  dispatch: (action: TokenInputAction) => void;
  options: readonly TriggerOption[];
  /** What the empty box says, with the agent's name: "Message Claude, or @ to mention…". */
  placeholder?: string;
  streaming?: boolean;
  onSubmit?: (afterTurn: boolean) => void;
  pictures?: DraftPictures;
  failure?: string;
  temporary?: boolean;
  sending?: number;
  saved?: { title: string; open(): void };
  onStop?: () => void;
}

export function ReplyComposer({
  box,
  onSend,
  ...props
}: Pick<TokenInputProps, "options" | "placeholder" | "streaming" | "onStop" | "agentTools"> & {
  box: ReplyBox;
  onSend?: SendReply;
}) {
  const { active, saved, sending, temporary } = useSyncExternalStore(box.subscribe, box.read);
  const earlier = saved[0];
  const pictures = usePromptImages("reply", active.images, box.attach);
  return (
    <TokenInput
      {...props}
      pictures={onSend ? pictures : undefined}
      state={active.input}
      dispatch={box.dispatch}
      onSubmit={onSend ? (afterTurn) => void box.send(onSend, afterTurn) : undefined}
      sending={sending}
      temporary={temporary}
      failure={active.error && (active.retry ? "Unconfirmed · " : "Not sent · ") + active.error}
      saved={
        earlier && {
          title: earlier.error ? "Review unsent reply" : "Return to draft",
          open: box.swap,
        }
      }
    />
  );
}

export function TokenInput({
  state,
  dispatch,
  options,
  placeholder = "Message Claude, or @ to mention…",
  streaming = false,
  onSubmit,
  agentTools,
  failure,
  pictures,
  temporary,
  sending = 0,
  saved,
  onStop,
}: TokenInputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [sentHeight, setSentHeight] = useState(0);
  const filtered = useMemo(
    () => filterTriggerOptions(state.trigger, options),
    [state.trigger, options],
  );
  const menuOpen = !agentTools?.optionsOpen && Boolean(state.trigger) && filtered.length > 0;
  const serialized = useMemo(() => serializeTokenInput(state), [state]);
  const canSend =
    !agentTools?.external &&
    !agentTools?.pending &&
    !pictures?.blocked &&
    Boolean(serialized.text || serialized.tokens.length || pictures?.images.length);

  const follow = agentTools?.follow;
  const paired =
    agentTools?.awaitingAnswer &&
    !!pictures?.images.length &&
    !pictures.problem &&
    !agentTools.problem;
  const afterTurn = follow?.queue ?? false;
  const queue = follow?.working && afterTurn;
  const canSteer = follow?.working && follow.steer;
  const label = failure
    ? "Retry message"
    : queue
      ? "Queue message"
      : canSteer
        ? "Send now"
        : "Send message";
  const commitSend = (queued = afterTurn) => {
    if (!canSend) return;
    if (onSubmit) {
      // An immediate rejection should not collapse and reopen the box
      // between frames. The next draft takes its own height as soon as
      // the reader starts typing.
      setSentHeight(inputRef.current?.parentElement?.offsetHeight ?? 0);
      onSubmit(queued);
    } else dispatch({ type: "clear", resetHistory: true });
  };

  const handleGlobalShortcut = (event: KeyboardEvent<HTMLElement>): boolean => {
    if (!primaryKey(event) || event.altKey) return false;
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

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    pictures?.field.onPaste(event);
    if (event.defaultPrevented || !state.allSelected) return;
    event.preventDefault();
    const pasted = event.clipboardData.getData("text/plain");
    dispatch({ type: "replace-all", text: pasted });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.defaultPrevented || composing(event.nativeEvent) || handleGlobalShortcut(event))
      return;

    if (
      event.key === "Tab" &&
      event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      agentTools?.cycle &&
      !menuOpen
    ) {
      event.preventDefault();
      if (!event.repeat) agentTools.cycle();
      return;
    }
    // A modified Enter sends the written prompt even with suggestions
    // open. Plain Enter still chooses an item and Shift Enter breaks a line.
    if (event.key === "Enter" && !event.altKey && primaryKey(event)) {
      event.preventDefault();
      if (!event.repeat) commitSend(follow?.steer && event.shiftKey ? !afterTurn : afterTurn);
      return;
    }
    const last = follow?.rows.at(-1);
    if (
      event.key === "ArrowUp" &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !state.draftText &&
      !state.segments.length &&
      !pictures?.images.length &&
      last?.edit &&
      !last.busy
    ) {
      event.preventDefault();
      if (!event.repeat) last.edit(event.currentTarget);
      return;
    }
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
          event.preventDefault();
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
      if (
        (event.key === "Enter" && !event.shiftKey && !event.altKey) ||
        (event.key === "Tab" && !event.shiftKey)
      ) {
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
    if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (!event.repeat) commitSend();
    }
  };

  const mentionsOpen = state.trigger?.char === "@";
  const toggleMentions = () => {
    dispatch({ type: "toggle-trigger", char: "@" });
    inputRef.current?.focus();
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- copy and cut come up from the field and the tokens inside.
    <div
      role="group"
      aria-label="Prompt composer"
      data-slot="token-input"
      data-empty={!state.segments.length && !state.draftText && !pictures?.images.length}
      onDragOver={pictures?.field.onDragOver}
      onDrop={pictures?.field.onDrop}
      data-all-selected={state.allSelected ? "true" : "false"}
      {...stylex.props(styles.card)}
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
          {...stylex.props(styles.menu)}
        >
          <div {...stylex.props(styles.menuHeader)}>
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
                {...stylex.props(styles.option, active && styles.optionActive)}
              >
                <V2Icon name={TOKEN_ICON[option.kind]} size={13} xstyle={styles.optionIcon} />
                <span {...stylex.props(styles.optionLabel)}>{option.label}</span>
                {option.meta && (
                  <span {...stylex.props(text.mono, text.truncate, styles.optionMeta)}>
                    {option.meta}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div
        {...stylex.props(
          styles.contents,
          agentTools?.awaitingAnswer && styles.underQuestion,
          paired && styles.paired,
        )}
      >
        {agentTools?.problem}
        {pictures && <Pictures pictures={pictures} besideText={paired} />}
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
          {...stylex.props(
            styles.buffer,
            paired && styles.besideImages,
            sending > 0 && !canSend && sentHeight > 44 && styles.held(sentHeight),
          )}
        >
          {state.segments.map((segment, index) => {
            if (segment.type === "text") {
              return (
                <span
                  key={`txt:${index}`}
                  {...stylex.props(styles.segment, state.allSelected && styles.segmentSelected)}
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
                {...stylex.props(styles.chip, state.allSelected && styles.chipSelected)}
              >
                <span {...stylex.props(styles.chipIcon)}>
                  <V2Icon name={TOKEN_ICON[token.kind]} size={12} />
                </span>
                <span
                  {...tooltip(token.kind === "quote" ? token.value : undefined)}
                  {...stylex.props(text.truncate)}
                >
                  {token.label}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${token.label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    dispatch({ type: "remove-token", id: token.id });
                    inputRef.current?.focus();
                  }}
                  {...stylex.props(styles.chipRemove)}
                >
                  <V2Icon name="x" size={11} />
                </button>
              </span>
            );
          })}
          <textarea
            ref={inputRef}
            rows={2}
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
            placeholder={state.segments.length === 0 ? placeholder : undefined}
            aria-label="Prompt input with tokens"
            {...stylex.props(styles.input)}
          />
        </div>
      </div>
      {/* Keep Send in the same place while an agent works. */}
      <div {...stylex.props(styles.bar)}>
        <IconButton
          aria-label="Add a mention"
          aria-expanded={mentionsOpen}
          data-trigger-btn="@"
          data-active={mentionsOpen ? "true" : "false"}
          active={mentionsOpen}
          xstyle={styles.add}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={toggleMentions}
        >
          <V2Icon name="plus" size={15} />
        </IconButton>
        {pictures && <AddImages pictures={pictures} />}
        <div {...stylex.props(styles.tools)}>{agentTools?.controls}</div>
        <div
          role="status"
          {...stylex.props(styles.status, !!(temporary || failure || saved) && styles.attention)}
        >
          {temporary && (
            <span
              {...tooltip("Storage is unavailable. Copy the draft before reloading.")}
              {...stylex.props(styles.failure, text.truncate)}
            >
              Only until reload
            </span>
          )}
          {failure && (
            <span {...tooltip(failure)} {...stylex.props(styles.failure, text.truncate)}>
              {failure}
            </span>
          )}
          {(sending > 0 || agentTools?.pending) && (
            <span {...stylex.props(styles.sending, text.truncate)}>
              <LoadingText>
                {agentTools?.pending
                  ? `Changing ${agentTools.pending.toLowerCase()}…`
                  : sending === 1
                    ? "Sending…"
                    : `Sending ${sending} replies…`}
              </LoadingText>
            </span>
          )}
          {saved && (
            <Button
              variant="ghost"
              xstyle={styles.recover}
              onClick={() => {
                saved.open();
                inputRef.current?.focus({ preventScroll: true });
              }}
            >
              {saved.title}
            </Button>
          )}
        </div>
        {streaming && (
          <Button
            variant="ghost"
            data-slot="stop-agent-btn"
            // An agent that Med does not run cannot be stopped from here.
            disabled={!onStop}
            onClick={onStop}
            aria-label="Stop running agent"
            title="Stop"
            xstyle={styles.send}
          >
            <V2Icon name="stop" size={13} />
          </Button>
        )}
        {follow && (follow.working || !!follow.rows.length) && (
          <SendOptions
            follow={follow}
            onOpenChange={agentTools?.onOptionsOpenChange}
            canSend={canSend}
            retry={!!failure}
            submit={commitSend}
            focus={() => inputRef.current?.focus({ preventScroll: true })}
          />
        )}
        <Button
          variant="primary"
          data-slot="send-btn"
          disabled={!canSend}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            commitSend();
            if (event.detail === 0) inputRef.current?.focus({ preventScroll: true });
          }}
          aria-label={label}
          title={queue && !failure ? "Queue for next turn" : label}
          keys={follow?.working ? "Mod+Enter" : "Enter"}
          xstyle={styles.send}
        >
          <V2Icon name={failure ? "refresh" : queue ? "clock" : "arrow-up"} size={15} />
        </Button>
      </div>
    </div>
  );
}

const menuInset = "5px";
const styles = stylex.create({
  // The message box, as classic Med's: a raised card with a hairline that
  // firms while anything inside has the focus, and a soft shadow under it.
  card: {
    position: "relative",
    containerType: "inline-size",
    display: "flex",
    flexDirection: "column",
    gap: 8,
    paddingTop: 12,
    paddingInline: 14,
    paddingBottom: 8,
    borderRadius: radius.xl,
    backgroundColor: tokens.raised,
    boxShadow: {
      default: `0 0 0 1px ${tokens.line}, 0 1px 2px rgb(0 0 0 / 0.1), 0 10px 28px -16px rgb(0 0 0 / 0.4)`,
      ":focus-within": `0 0 0 1px ${tokens.lineStrong}, 0 1px 2px rgb(0 0 0 / 0.1), 0 10px 28px -16px rgb(0 0 0 / 0.4)`,
    },
    transitionProperty: "box-shadow",
    transitionDuration: "160ms",
    transitionTimingFunction: ease.out,
  },

  menu: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "calc(100% + 8px)",
    zIndex: 30,
    maxHeight: 224,
    overflowY: "auto",
    padding: menuInset,
    borderRadius: radius.menu,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
  },
  menuHeader: {
    paddingTop: 4,
    paddingInline: 8,
    paddingBottom: 5,
    fontSize: 11,
    color: tokens.faint,
    display: "flex",
    justifyContent: "space-between",
  },
  option: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: { default: 30, "@media (pointer: coarse)": 40 },
    paddingBlock: 0,
    paddingInline: 8,
    borderWidth: 0,
    borderRadius: `calc(${radius.menu} - ${menuInset})`,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12.5,
    textAlign: "left",
    cursor: "pointer",
  },
  optionActive: { backgroundColor: tokens.fillStrong },
  optionIcon: { color: tokens.muted },
  optionLabel: { fontWeight: 480 },
  optionMeta: {
    marginLeft: "auto",
    fontSize: 11,
    color: tokens.faint,
  },

  // Chips and the text input wrap together as lines of prose, from the top
  // of a box two lines high.
  // The actions stay outside this scroll area on a short phone with both a
  // question above the reply and multiple screenshots above the editor.
  contents: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    minWidth: 0,
    maxHeight: "max(72px, 40dvh)",
    overflowY: "auto",
    overscrollBehaviorY: "contain",
  },
  // When the keyboard or a landscape screen leaves little room, reserve
  // a readable question and a full choice above the reply controls.
  underQuestion: {
    maxHeight: "clamp(44px, calc(100dvh - 260px), 40dvh)",
  },
  paired: { flexDirection: { default: "column", "@media (max-height: 420px)": "row" } },
  besideImages: {
    minWidth: 0,
    flexGrow: { default: 0, "@media (max-height: 420px)": 1 },
    flexShrink: { default: 0, "@media (max-height: 420px)": 1 },
  },
  buffer: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    alignContent: "flex-start",
    columnGap: 6,
    rowGap: 4,
    flexShrink: 0,
    minHeight: 44,
    maxHeight: "max(60px, min(32dvh, 264px))",
    overflowY: "auto",
    cursor: "text",
  },
  held: (height: number) => ({ minHeight: `min(${height}px, max(60px, 32dvh))` }),
  segment: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontSize: { default: 14, "@media (pointer: coarse)": 16 },
    lineHeight: 1.55,
    borderRadius: 3,
  },
  segmentSelected: { backgroundColor: tokens.accentSoft },
  chip: {
    maxWidth: "100%",
    boxSizing: "border-box",
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    height: 24,
    paddingBlock: 0,
    paddingRight: 7,
    paddingLeft: 8,
    borderRadius: 6,
    fontSize: 12.5,
    fontWeight: 450,
    backgroundColor: `color-mix(in srgb, ${tokens.text} 7%, transparent)`,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    color: tokens.text,
    transitionProperty: "background-color, box-shadow",
    transitionDuration: "120ms",
    transitionTimingFunction: ease.out,
  },
  chipSelected: {
    backgroundColor: tokens.accentSoft,
    boxShadow: `inset 0 0 0 1px ${tokens.accentLine}`,
  },
  chipIcon: {
    color: tokens.muted,
    display: "inline-flex",
    alignItems: "center",
  },
  chipRemove: {
    display: "inline-flex",
    borderWidth: 0,
    padding: 0,
    marginLeft: 1,
    backgroundColor: "transparent",
    color: tokens.faint,
    cursor: "pointer",
  },
  input: {
    width: "100%",
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "100%",
    minWidth: 0,
    resize: "none",
    fieldSizing: "content",
    overflowWrap: "anywhere",
    maxHeight: "max(60px, min(32dvh, 264px))",
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: { default: 14, "@media (pointer: coarse)": 16 },
    lineHeight: 1.55,
    outline: "none",
    "::placeholder": { color: tokens.faint },
  },

  // The buttons reach past the text's edge by their padding, so the "+"
  // lines up with the text and send sits in the corner's curve.
  bar: {
    display: "flex",
    alignItems: "center",
    minHeight: { default: 34, "@media (pointer: coarse)": 40 },
    flexWrap: "wrap",
    columnGap: {
      default: 4,
      "@container (min-width: 305px) and (max-width: 484px)": 2,
      "@container (max-width: 304px)": 0,
    },
    marginLeft: -8,
    marginRight: -6,
  },
  tools: { display: "flex", flex: "1", minWidth: 0, alignItems: "center" },
  status: { display: "flex", alignItems: "center", gap: 4, minWidth: 0 },
  attention: {
    order: 1,
    flexBasis: "100%",
    paddingInline: 8,
    paddingTop: 3,
    boxSizing: "border-box",
  },
  sending: {
    position: "absolute",
    top: -26,
    right: 8,
    maxWidth: "60%",
    backgroundColor: tokens.raised,
    borderRadius: radius.pill,
    paddingInline: 8,
    lineHeight: "21px",
    color: tokens.muted,
    fontSize: 12,
  },
  failure: { fontSize: 12, color: tokens.warning },
  recover: {
    fontSize: 12,
    paddingInline: 6,
    height: { default: 28, "@media (pointer: coarse)": 40 },
  },
  add: {
    width: { default: 28, "@media (pointer: coarse)": 40 },
    height: { default: 28, "@media (pointer: coarse)": 40 },
    borderRadius: radius.pill,
  },
  send: {
    width: { default: 28, "@media (pointer: coarse)": 40 },
    height: { default: 28, "@media (pointer: coarse)": 40 },
    paddingInline: 0,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
});
