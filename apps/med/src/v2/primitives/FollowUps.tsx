import * as stylex from "@stylexjs/stylex";
import { useCallback, useRef, useState } from "react";
import { useWindowEvent } from "@/v2/effects/use-event";
import { Button, IconButton } from "@/v2/primitives/controls";
import { Keycaps } from "@/v2/primitives/Keycaps";
import { focusMenu, menuKey } from "@/v2/primitives/menu-keys";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { radius, tokens } from "@/v2/theme/tokens.stylex";

type Action = (origin: HTMLElement) => void;
export interface QueuedReply {
  id: string;
  text: string;
  busy: boolean;
  afterTurn: boolean;
  edit?: Action;
  sendNow?: Action;
  remove?: Action;
}
export interface FollowUps {
  working: boolean;
  steer: boolean;
  queue: boolean;
  rows: readonly QueuedReply[];
}

/** The same actions live under a waiting message and in the send menu,
 * so a reader mid-thread never has to move to the end to get them back. */
export function QueueActions({
  message,
  close,
  latest,
}: {
  message: QueuedReply;
  close?: (editing?: boolean) => void;
  latest?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const run = (act: Action | undefined, node: HTMLElement) => {
    if (!act || message.busy) return;
    act(node);
    close?.(act === message.edit);
  };
  const role = close ? "menuitem" : undefined;
  return (
    <div data-slot="queue-actions" {...stylex.props(styles.actions)}>
      {message.sendNow && (
        <Button
          role={role}
          variant="ghost"
          xstyle={styles.action}
          disabled={message.busy}
          onClick={(e) => run(message.sendNow, e.currentTarget)}
        >
          Send now
        </Button>
      )}
      {message.edit && (
        <Button
          role={role}
          variant="ghost"
          xstyle={styles.action}
          disabled={message.busy}
          keys={latest ? "Up" : undefined}
          title="Recall message"
          onClick={(e) => run(message.edit, e.currentTarget)}
        >
          Edit
        </Button>
      )}
      {close && message.remove && (
        <Button
          role={role}
          variant={asking ? "danger" : "ghost"}
          xstyle={styles.action}
          disabled={message.busy}
          onClick={(e) => {
            if (asking) run(message.remove, e.currentTarget);
            else setAsking(true);
          }}
        >
          {asking ? "Confirm removal" : "Remove"}
        </Button>
      )}
    </div>
  );
}

export function SendOptions({
  follow,
  onOpenChange,
  canSend,
  retry,
  submit,
  focus,
}: {
  follow: FollowUps;
  onOpenChange?: (show: boolean) => void;
  canSend: boolean;
  retry: boolean;
  submit: (afterTurn: boolean) => void;
  focus: () => void;
}) {
  const { working, steer, queue, rows } = follow;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const mount = useCallback(
    (node: HTMLDivElement | null) => {
      menu.current = node;
      onOpenChange?.(!!node);
      if (node) focusMenu(node);
    },
    [onOpenChange],
  );
  const options = working && steer && !retry;
  const count = rows.length;
  const active = options || count > 0;
  if (open && !active) setOpen(false);
  const close = (editing = false) => {
    setOpen(false);
    if (!editing && trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    else focus();
  };
  useWindowEvent(
    "pointerdown",
    (event) => {
      if (!open || !(event.target instanceof Node)) return;
      if (!menu.current?.contains(event.target) && !trigger.current?.contains(event.target))
        setOpen(false);
    },
    { capture: true },
  );
  if (!active) return null;
  const choose = (afterTurn: boolean) => {
    if (!canSend) return;
    setOpen(false);
    submit(afterTurn);
    focus();
  };
  return (
    <>
      <IconButton
        ref={trigger}
        aria-label={count ? `Send options, ${count} queued` : "Send options"}
        aria-haspopup="menu"
        aria-expanded={open}
        shape="pill"
        xstyle={styles.split}
        disabled={!canSend && !count}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <V2Icon name={count ? "clock" : "chevron"} size={14} />
        {count > 0 && <span {...stylex.props(styles.count)}>{count}</span>}
      </IconButton>
      {open && (
        <div
          ref={mount}
          role="menu"
          tabIndex={-1}
          aria-label="Send options"
          onKeyDown={(event) => menuKey(event, close)}
          {...stylex.props(styles.menu)}
        >
          {options &&
            [queue, !queue].map((afterTurn, i) => {
              const chord = i ? "Mod+Shift+Enter" : "Mod+Enter";
              return (
                <Button
                  key={String(afterTurn)}
                  role="menuitem"
                  variant="ghost"
                  xstyle={styles.choice}
                  keys={chord}
                  disabled={!canSend}
                  onClick={() => choose(afterTurn)}
                >
                  <V2Icon name={afterTurn ? "clock" : "arrow-up"} size={14} />
                  <span {...stylex.props(styles.label)}>
                    {afterTurn ? "Queue for next turn" : "Send now"}
                  </span>
                  <Keycaps chord={chord} />
                </Button>
              );
            })}
          {rows.map((message, index) => (
            <div key={message.id} {...stylex.props(styles.row)}>
              <div {...stylex.props(styles.when)}>
                {message.afterTurn ? "Next turn" : "Next step"}
                {!message.edit && " · Attached context unavailable for editing"}
              </div>
              <div {...stylex.props(styles.body, text.truncate)}>{message.text}</div>
              <QueueActions message={message} latest={index === rows.length - 1} close={close} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
const touch = "@media (pointer: coarse)";
const menuInset = "5px";
const styles = stylex.create({
  split: {
    position: "relative",
    flexShrink: 0,
    height: { default: 28, [touch]: 40 },
    width: { default: 28, [touch]: 40 },
    borderRadius: radius.pill,
  },
  count: {
    position: "absolute",
    top: 0,
    right: 0,
    minWidth: 12,
    paddingInline: 2,
    boxSizing: "border-box",
    backgroundColor: tokens.raised,
    color: tokens.text,
    fontSize: 10,
    lineHeight: "12px",
    borderRadius: radius.pill,
  },
  menu: {
    position: "absolute",
    bottom: { default: 45, [touch]: 53 },
    right: 4,
    zIndex: 33,
    width: 294,
    maxWidth: "100%",
    maxHeight: "min(360px,46dvh)",
    boxSizing: "border-box",
    padding: menuInset,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
    borderRadius: radius.lg,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  choice: {
    borderRadius: `calc(${radius.lg} - ${menuInset})`,
    display: "flex",
    alignItems: "center",
    gap: 6,
    justifyContent: "flex-start",
    width: "100%",
    height: { default: 32, [touch]: 40 },
    paddingInline: 9,
    fontSize: 12.5,
  },
  label: { flex: "1", textAlign: "left" },
  row: {
    paddingBlock: 4,
    paddingInline: 5,
    borderTopStyle: "solid",
    borderTopWidth: 1,
    borderTopColor: tokens.line,
  },
  when: { fontSize: 11, color: tokens.faint, paddingInline: 4, paddingTop: 3 },
  body: { fontSize: 13, color: tokens.text, paddingInline: 4, paddingBlock: 3 },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: 3,
    justifyContent: "flex-end",
    flexWrap: "wrap",
  },
  action: { height: { default: 26, [touch]: 40 }, paddingInline: 7, fontSize: 12 },
});
