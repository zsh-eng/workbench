import * as stylex from "@stylexjs/stylex";
import { createContext, useContext, type ReactNode } from "react";
import { FileIcon } from "@/v2/theme/icons";
import { tokens, font } from "@/v2/theme/tokens.stylex";
import { tooltip } from "@/v2/primitives/Tooltip";

export type ResolveFile = (
  value: string,
  inline: boolean,
) =>
  | null
  | {
      request: (element: HTMLElement | null) => void;
    }
  | {
      path: string;
      title: string;
      open: (button: HTMLButtonElement) => void;
    };

/** Only a thread with a checkout supplies a resolver. A path becomes an
 * action only after the checkout has confirmed it. */
export const ThreadFiles = createContext<ResolveFile | null>(null);

export function ThreadFile({
  value,
  inline = false,
  children,
  fallback,
}: {
  value: string;
  inline?: boolean;
  children: ReactNode;
  fallback: ReactNode;
}) {
  const file = useContext(ThreadFiles)?.(value, inline);
  if (!file) return fallback;
  if ("request" in file) return <span ref={file.request}>{fallback}</span>;
  return (
    <button
      type="button"
      data-slot="thread-file"
      aria-label={"Open " + file.title}
      {...tooltip(file.title)}
      onClick={(event) => file.open(event.currentTarget)}
      {...stylex.props(styles.file)}
    >
      <span {...stylex.props(styles.icon)}>
        <FileIcon path={file.path} size={13} />
      </span>
      {children}
    </button>
  );
}

const styles = stylex.create({
  icon: { display: "inline-flex", verticalAlign: "-0.14em", marginInlineEnd: "0.3em" },
  file: {
    display: "inline",
    maxWidth: "100%",
    paddingBlock: "0.14em",
    paddingInline: "0.42em",
    margin: 0,
    fontFamily: font.ui,
    fontSize: "0.86em",
    fontWeight: 450,
    lineHeight: 1.25,
    textAlign: "inherit",
    backgroundColor: tokens.fill,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    borderWidth: 0,
    borderRadius: 6,
    color: tokens.text,
    cursor: "pointer",
    overflowWrap: "anywhere",
    textDecorationLine: { default: "none", ":hover": "underline" },
    textUnderlineOffset: "0.18em",
    outlineOffset: 2,
  },
});
