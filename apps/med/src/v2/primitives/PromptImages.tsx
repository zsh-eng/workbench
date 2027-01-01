import { LoadingText } from "@/v2/primitives/LoadingText";
import * as stylex from "@stylexjs/stylex";
import { useRef, useState } from "react";
import { imageAccept, type DraftPictures } from "@/v2/effects/use-prompt-images";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { tokens, radius } from "@/v2/theme/tokens.stylex";
import { ImageViewer, imageSource, type ThumbImage } from "@/web/components/session/ImageThumbs";

export function AddImages({ pictures }: { pictures: DraftPictures }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton
        aria-label="Attach images"
        shape="pill"
        xstyle={styles.attach}
        disabled={pictures.disabled || pictures.images.length >= 10}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => input.current?.click()}
      >
        <V2Icon name="image" size={15} />
      </IconButton>
      <input
        hidden
        type="file"
        accept={imageAccept}
        multiple
        ref={input}
        aria-label="Choose images"
        onChange={(event) => {
          const input = event.currentTarget;
          pictures.add([...(input.files ?? [])]);
          input.value = "";
          input
            .closest('[data-slot="token-input"],main')
            ?.querySelector("textarea")
            ?.focus({ preventScroll: true });
        }}
      />
    </>
  );
}

/** A single bounded row, shared by drafts and the images in a transcript. */
export function Pictures({
  pictures,
  sent,
  besideText,
}: {
  besideText?: boolean;
  pictures?: DraftPictures;
  sent?: readonly ThumbImage[];
}) {
  const row = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const entries = pictures
    ? pictures.images.map((entry) => ({
        id: entry.id,
        image: entry.state === "ready" ? entry.image : undefined,
        reading: entry.state === "reading",
      }))
    : (sent ?? []).map((image, i) => ({ id: String(i), image, reading: false }));
  if (!entries.length && !pictures?.problem) return null;
  const available = entries.flatMap((entry) =>
    entry.image ? [{ id: entry.id, image: entry.image }] : [],
  );
  const selected = available.findIndex((entry) => entry.id === shown);
  return (
    <>
      {entries.length > 0 && (
        <div
          ref={row}
          role="group"
          aria-label={pictures ? "Images to send" : "Images"}
          {...stylex.props(styles.row, besideText && styles.besideText)}
        >
          {entries.map(({ id, image, reading }, index) => (
            <div
              key={id}
              data-slot="prompt-image"
              {...stylex.props(styles.frame, !!pictures && styles.editable)}
            >
              {image ? (
                <button
                  type="button"
                  aria-label={pictures ? `Show attachment ${index + 1}` : `Show image ${index + 1}`}
                  {...stylex.props(styles.show)}
                  onClick={() => setShown(id)}
                >
                  <img alt="" src={imageSource(image)} {...stylex.props(styles.image)} />
                </button>
              ) : (
                <span {...stylex.props(styles.empty)}>
                  {reading ? <LoadingText>Reading…</LoadingText> : "Missing"}
                </span>
              )}
              {pictures && (
                <IconButton
                  shape="pill"
                  aria-label={`Remove attachment ${index + 1}`}
                  xstyle={styles.remove}
                  disabled={pictures.disabled}
                  onClick={(event) => {
                    const editor = event.currentTarget
                      .closest('[data-slot="token-input"],main')
                      ?.querySelector("textarea");
                    pictures.remove(id);
                    editor?.focus({ preventScroll: true });
                  }}
                >
                  <V2Icon name="x" size={11} />
                </IconButton>
              )}
            </div>
          ))}
        </div>
      )}
      {pictures?.problem && (
        <div role="alert" {...stylex.props(styles.problem)}>
          <span>{pictures.problem}</span>
          {!pictures.blocked && !pictures.temporary && (
            <IconButton aria-label="Dismiss image warning" onClick={pictures.dismiss}>
              <V2Icon name="x" size={12} />
            </IconButton>
          )}
        </div>
      )}
      {selected !== -1 && (
        <ImageViewer
          images={available.map((entry) => entry.image)}
          shown={selected}
          onShow={(at) => setShown(at === null ? null : (available[at]?.id ?? null))}
          thumbnail={(index) => row.current?.querySelectorAll("img")[index]}
        />
      )}
    </>
  );
}

const touch = "@media (pointer: coarse)";
const styles = stylex.create({
  attach: {
    flexShrink: 0,
    transform: "none",
    width: { default: 28, [touch]: 40 },
    height: { default: 28, [touch]: 40 },
  },
  row: {
    flexShrink: 0,
    display: "flex",
    gap: 8,
    maxWidth: "100%",
    overflowX: "auto",
    overscrollBehaviorX: "contain",
    padding: 3,
  },
  besideText: { maxWidth: { default: "100%", "@media (max-height: 420px)": "min(42%, 168px)" } },
  frame: {
    width: { default: 70, "@media (max-height:480px)": 52 },
    height: { default: 60, "@media (max-height:480px)": 44 },
    flexShrink: 0,
    position: "relative",
    backgroundColor: tokens.fill,
    borderRadius: radius.md,
  },
  editable: { marginTop: 4, marginRight: 4 },
  show: {
    display: "block",
    width: "100%",
    height: "100%",
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    borderRadius: radius.md,
    cursor: "zoom-in",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accent}` },
    outlineOffset: 1,
  },
  image: {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: "cover",
    borderRadius: radius.md,
  },
  remove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: { default: 22, [touch]: 32 },
    height: { default: 22, [touch]: 32 },
    backgroundColor: { default: tokens.raised, ":hover": tokens.menu },
    color: tokens.text,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
    transform: "none",
  },
  empty: {
    display: "grid",
    placeItems: "center",
    height: "100%",
    color: tokens.muted,
    fontSize: 11,
  },
  problem: {
    display: "flex",
    gap: 4,
    alignItems: "center",
    color: tokens.warning,
    fontSize: 12,
    paddingInline: 6,
  },
});
