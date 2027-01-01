import { Popover } from "@base-ui/react/popover";
import * as stylex from "@stylexjs/stylex";
import { createContext, useContext, type ReactNode } from "react";
import type { ResponseAnnotation } from "@/v2/behaviors/annotations";
import { ThemeScope, useScopeTheme } from "@/v2/theme/ThemeScope";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

export const AnnotationContext = createContext<readonly ResponseAnnotation[] | undefined>(
  undefined,
);

/** Run on prose nodes only. An ID must agree with the index before we
 * connect a reply to a passage. Leave unmatched examples untouched. */
export function AnnotationText({ value }: { value: string }) {
  const entries = useContext(AnnotationContext);
  if (!entries) return value;
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of value.matchAll(
    /:codex-annotation\{index="([1-9]\d*)"(?:\s+id="([^"]+)")?\}/g,
  )) {
    const index = Number(match[1]);
    const item = entries[index - 1];
    if (!item || (match[2] !== undefined && item.id !== match[2])) continue;
    parts.push(
      value.slice(from, match.index),
      <Annotation key={match.index} index={index} item={item} inline />,
    );
    from = match.index + match[0].length;
  }
  return [...parts, value.slice(from)];
}

export function Annotation({
  item,
  index,
  inline = false,
  quote,
}: {
  item: ResponseAnnotation;
  index: number;
  inline?: boolean;
  quote?: string;
}) {
  const theme = useScopeTheme();
  const comment = item.annotation?.trim();
  const label = quote ? "Quoted text" : `Annotation ${index}`;
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={220}
        data-slot={quote ? "inline-quote" : inline ? "annotation-reference" : "annotation-card"}
        aria-label={`${label}, ${comment || item.text}`}
        {...stylex.props(
          styles.trigger,
          quote ? styles.quoteButton : inline ? styles.reference : styles.card,
        )}
      >
        {quote ? (
          <>“{quote}”</>
        ) : inline ? (
          index
        ) : (
          <>
            <span {...stylex.props(styles.icon)}>
              <V2Icon name="comments" size={14} />
            </span>
            <span {...stylex.props(styles.preview)}>
              {comment && <span {...stylex.props(text.truncate)}>{comment}</span>}
              <span {...stylex.props(styles.quote, text.truncate)}>
                {item.artifactPrompt ? item.text : `“${item.text}”`}
              </span>
            </span>
          </>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align={inline || quote ? "center" : "end"}
          sideOffset={6}
          collisionPadding={10}
          {...stylex.props(styles.positioner)}
        >
          <Popover.Popup aria-label={label} {...stylex.props(styles.popup)}>
            <ThemeScope theme={theme} xstyle={styles.sheet}>
              {!quote && <span {...stylex.props(styles.caption)}>{index}.</span>}
              <div {...stylex.props(styles.detail)}>
                <div {...stylex.props(styles.caption)}>
                  {item.artifactPrompt ? "Artifact location" : "Selected text"}
                </div>
                <div>{item.text}</div>
                {comment && (
                  <>
                    <div {...stylex.props(styles.caption, styles.comment)}>User comment</div>
                    <div>{comment}</div>
                  </>
                )}
                {item.artifactPrompt && (
                  <details {...stylex.props(styles.comment)}>
                    <summary>Original prompt</summary>
                    {item.artifactPrompt}
                  </details>
                )}
              </div>
            </ThemeScope>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const styles = stylex.create({
  trigger: {
    fontFamily: font.ui,
    color: tokens.text,
    textAlign: "left",
    cursor: "pointer",
    borderWidth: 0,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: 2,
    backgroundColor: { default: "transparent", ":hover": tokens.fill },
  },
  quoteButton: {
    display: "inline",
    padding: 0,
    color: tokens.accent,
    fontSize: "inherit",
    lineHeight: "inherit",
    fontWeight: 500,
    borderRadius: 4,
    overflowWrap: "anywhere",
  },
  card: {
    display: "flex",
    alignItems: "flex-start",
    gap: 7,
    maxWidth: "min(340px, 90%)",
    marginRight: -10,
    paddingInline: 11,
    paddingBlock: 8,
    borderRadius: radius.md,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    fontSize: 14,
    lineHeight: 1.4,
  },
  icon: { display: "flex", marginTop: 3, color: tokens.muted, flexShrink: 0 },
  preview: { minWidth: 0, display: "flex", flexDirection: "column" },
  quote: { color: tokens.muted, fontSize: 12.5 },
  reference: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    verticalAlign: "0.08em",
    minWidth: 20,
    height: 20,
    paddingInline: 5,
    fontSize: 11.5,
    fontWeight: 500,
    borderRadius: 10,
    backgroundColor: { default: tokens.fill, ":hover": tokens.line },
    color: tokens.muted,
  },
  positioner: { zIndex: 85, outline: "none" },
  popup: { outline: "none" },
  sheet: {
    display: "flex",
    gap: 9,
    width: "min(390px, calc(100vw - 24px))",
    maxHeight: "min(55dvh, var(--available-height))",
    boxSizing: "border-box",
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: 15,
    fontSize: 13.5,
    lineHeight: 1.5,
    backgroundColor: tokens.menu,
    borderRadius: radius.md,
    boxShadow: tokens.shadowFloat,
  },
  caption: { fontSize: 12.5, color: tokens.muted },
  comment: { marginTop: 12 },
  detail: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", minWidth: 0 },
});
