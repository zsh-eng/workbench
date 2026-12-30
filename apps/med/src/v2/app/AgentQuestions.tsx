import * as stylex from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { OwnedPermission, OwnedQuestion, PermissionReply } from "@/shared/owned-session";
import { composing } from "@/v2/effects/keyboard";
import { useWindowEvent } from "@/v2/effects/use-event";
import { Button } from "@/v2/primitives/controls";
import { Keycaps } from "@/v2/primitives/Keycaps";
import { V2Icon } from "@/v2/theme/icons";
import { radius, tokens } from "@/v2/theme/tokens.stylex";

interface Selection {
  choices: string[];
  extra: string;
}

function answer({ choices, extra }: Selection) {
  return [...choices, extra.trim()].filter(Boolean).join(", ");
}

/** The prompt belongs to this request, independent of the unsent reply.
 * A single choice answers directly. A set of answers goes together. */
export function AgentQuestions({
  permission,
  questions,
  onReply,
}: {
  permission: OwnedPermission;
  questions: OwnedQuestion[];
  onReply(id: string, option: string, reply?: PermissionReply): Promise<void>;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState<Selection[]>(() =>
    questions.map(() => ({ choices: [], extra: "" })),
  );
  const [current, setCurrent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const direct = questions.length === 1 && !questions[0]!.multiSelect;
  const answered = values.filter(answer).length;
  const skip = permission.options.find((option) => option.kind.startsWith("reject"));
  const accept = permission.options.find((option) => option.kind.startsWith("allow"));
  const editor = () =>
    card.current
      ?.closest('[data-slot="reply-dock"]')
      ?.querySelector<HTMLTextAreaElement>('[data-slot="token-input"] textarea');
  const group = (index: number) =>
    card.current?.querySelector<HTMLElement>(`[data-question="${index}"]`);

  async function respond(option: string, reply?: PermissionReply) {
    if (busy) return;
    setBusy(true);
    setError("");
    const input = editor();
    if (card.current?.contains(document.activeElement) || document.activeElement === document.body)
      input?.focus({ preventScroll: true });
    try {
      await onReply(permission.id, option, reply);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not answer. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function submit(all: Selection[]) {
    if (!accept || !all.every(answer)) return;
    void respond(accept.id, {
      answers: Object.fromEntries(questions.map((q, i) => [q.question, answer(all[i]!)])),
    });
  }
  function advance(all: Selection[], index: number) {
    const later = all.findIndex((entry, i) => i > index && !answer(entry));
    const next = later < 0 ? all.findIndex((entry) => !answer(entry)) : later;
    if (next < 0) return;
    setCurrent(next);
    const target = group(next);
    // Keep the empty composer as the keyboard entry point. Inside the card
    // the focus must move with the numbered choices, even from a text field.
    if (card.current?.contains(document.activeElement))
      target?.querySelector<HTMLElement>("button,input")?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }
  function pick(index: number, label: string) {
    if (busy) return;
    const q = questions[index]!;
    const previous = values[index]!;
    const choices = q.multiSelect
      ? q.options.map((o) => o.label).filter((l) => previous.choices.includes(l) !== (l === label))
      : [label];
    const all = values.with(index, { choices, extra: q.multiSelect ? previous.extra : "" });
    setValues(all);
    setCurrent(index);
    setError("");
    if (direct) submit(all);
    else if (!q.multiSelect) advance(all, index);
  }

  // Number keys from an empty prompt are local to this card. Never capture
  // typed digits, IME confirmation, or a shortcut from a different surface.
  useWindowEvent(
    "keydown",
    (event) => {
      if (
        event.defaultPrevented ||
        composing(event) ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof HTMLElement)
      )
        return;
      const target = event.target;
      const blank =
        target instanceof HTMLTextAreaElement &&
        target === editor() &&
        !target.value &&
        target.closest('[data-slot="token-input"]')?.getAttribute("data-empty") === "true";
      const inCard = card.current?.contains(target) && !(target instanceof HTMLInputElement);
      if (!blank && !inCard) return;
      if (blank && event.key === "Enter" && answered === values.length) {
        event.preventDefault();
        if (!event.repeat) submit(values);
        return;
      }
      if (!/^[1-9]$/.test(event.key)) return;
      const q = questions[current]!;
      const index = Number(event.key) - 1;
      if (index > q.options.length) return;
      event.preventDefault();
      if (event.repeat || busy) return;
      if (index === q.options.length) group(current)?.querySelector("input")?.focus();
      else pick(current, q.options[index]!.label);
    },
    { capture: true },
  );

  return (
    <div
      role="group"
      aria-label="Question"
      ref={card}
      data-slot="question-card"
      {...stylex.props(styles.card)}
    >
      <div {...stylex.props(styles.questions)}>
        {questions.map((question, index) => {
          const here = current === index;
          const selection = values[index]!;
          const multi = question.multiSelect;
          return (
            <div
              key={index}
              role="group"
              aria-label={question.question}
              data-question={index}
              {...stylex.props(styles.group, index > 0 && styles.divider)}
            >
              <div {...stylex.props(styles.prompt)}>
                <span>
                  {questions.length > 1 && question.header && (
                    <span {...stylex.props(styles.hint, styles.category)}>{question.header}</span>
                  )}
                  {question.question}
                </span>
                {multi && <span {...stylex.props(styles.hint)}>Select any</span>}
              </div>
              {question.options.map(({ label, description }, at) => {
                const on = selection.choices.includes(label);
                return (
                  <Button
                    key={label}
                    variant="ghost"
                    disabled={busy}
                    aria-pressed={on}
                    aria-keyshortcuts={here && at < 9 ? String(at + 1) : undefined}
                    onFocus={() => setCurrent(index)}
                    onClick={() => pick(index, label)}
                    xstyle={[styles.choice, on && styles.chosen]}
                  >
                    <span {...stylex.props(styles.key)}>
                      {on ? (
                        <V2Icon name="check" size={14} />
                      ) : (
                        here && at < 9 && <Keycaps chord={String(at + 1)} />
                      )}
                    </span>
                    <span {...stylex.props(styles.copy)}>
                      <span>{label}</span>
                      {description && <span {...stylex.props(styles.hint)}>{description}</span>}
                    </span>
                  </Button>
                );
              })}
              <label {...stylex.props(styles.other)}>
                <span {...stylex.props(styles.key)}>
                  {here && question.options.length < 9 && (
                    <Keycaps chord={String(question.options.length + 1)} />
                  )}
                </span>
                <input
                  onFocus={() => setCurrent(index)}
                  value={selection.extra}
                  maxLength={10000}
                  disabled={busy}
                  aria-label={`Your answer to ${question.question}`}
                  placeholder={question.options.length ? "Other…" : "Your answer…"}
                  onChange={(event) => {
                    setValues(
                      values.with(index, {
                        choices: multi ? selection.choices : [],
                        extra: event.target.value,
                      }),
                    );
                    setError("");
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || composing(event.nativeEvent) || event.repeat)
                      return;
                    event.preventDefault();
                    if (answered === questions.length) submit(values);
                    else if (answer(selection)) advance(values, index);
                  }}
                  {...stylex.props(styles.input)}
                />
              </label>
            </div>
          );
        })}
      </div>
      {error && (
        <div role="alert" {...stylex.props(styles.error)}>
          {error}
        </div>
      )}
      <div {...stylex.props(styles.footer)}>
        <span {...stylex.props(styles.hint, styles.progress)}>
          {questions.length > 1
            ? `${answered} of ${questions.length} answered`
            : questions[0]?.header || permission.title}
        </span>
        {skip && (
          <Button
            variant="ghost"
            xstyle={styles.action}
            disabled={busy}
            onClick={() => void respond(skip.id)}
          >
            {skip.name}
          </Button>
        )}
        {accept && (!direct || !!values[0]?.extra || !questions[0]?.options.length || !!error) && (
          <Button
            variant="primary"
            xstyle={styles.action}
            disabled={busy || answered !== values.length}
            onClick={() => submit(values)}
          >
            {accept.name}
          </Button>
        )}
      </div>
    </div>
  );
}

const touch = "@media (pointer: coarse)";
const styles = stylex.create({
  card: {
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    maxHeight: "min(46dvh, 440px)",
    borderRadius: radius.lg,
    backgroundColor: tokens.raised,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    color: tokens.text,
    fontSize: 13,
    lineHeight: 1.45,
    overflowWrap: "anywhere",
  },
  questions: {
    minHeight: 0,
    overflowY: "auto",
    overscrollBehaviorY: "contain",
    scrollPaddingBlock: 6,
  },
  group: { paddingBlock: 8, paddingInline: 8 },
  divider: { boxShadow: `inset 0 1px ${tokens.line}` },
  category: { display: "block" },
  prompt: {
    paddingInline: 8,
    paddingBlock: 4,
    display: "flex",
    justifyContent: "space-between",
    gap: 10,
    fontWeight: 550,
  },
  choice: {
    height: "auto",
    minHeight: { default: 34, [touch]: 44 },
    width: "100%",
    textAlign: "left",
    justifyContent: "flex-start",
    alignItems: "start",
    paddingInline: 8,
    paddingBlock: 6,
    gap: 9,
    color: tokens.text,
    fontWeight: 450,
    lineHeight: 1.45,
    whiteSpace: "normal",
    fontSize: 13,
    transform: "none",
  },
  key: {
    display: "flex",
    width: 18,
    height: 19,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
    color: tokens.accent,
  },
  chosen: { backgroundColor: tokens.fill },
  copy: { display: "flex", flexDirection: "column", minWidth: 0 },
  hint: { fontSize: 12, color: tokens.muted, fontWeight: 400 },
  other: {
    display: "flex",
    alignItems: "center",
    gap: 9,
    paddingInline: 8,
    minHeight: { default: 32, [touch]: 44 },
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":focus-within": tokens.fill },
  },
  input: {
    minWidth: 0,
    flex: "1",
    padding: 0,
    outline: "none",
    borderWidth: 0,
    backgroundColor: "transparent",
    color: tokens.text,
    fontSize: { default: 13, [touch]: 16 },
    height: 30,
  },
  footer: {
    paddingInline: 12,
    paddingBlock: 6,
    display: "flex",
    gap: 6,
    alignItems: "center",
    boxShadow: `inset 0 1px ${tokens.line}`,
  },
  action: { height: { default: 28, [touch]: 40 }, fontSize: 12 },
  progress: {
    flex: "1",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  error: {
    paddingInline: 12,
    color: tokens.red,
    fontSize: 12,
    maxHeight: "8dvh",
    overflowY: "auto",
  },
});
