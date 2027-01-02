import { useLayoutEffect, useRef, useState } from "react";
import { X, ZoomIn, ZoomOut } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { imageMotion } from "../design/imageMotion";
import { d } from "../design/tokens.stylex";
import type { Photo } from "./workspace";

const s = stylex.create({
  stage: {
    inset: 0,
    position: "fixed",
    maxWidth: "none",
    maxHeight: "none",
    width: "100vw",
    height: "100dvh",
    margin: 0,
    overflow: "hidden",
    overscrollBehavior: "none",
    touchAction: "none",
    userSelect: "none",
    // Only the controls need a focus ring. The dialog fills the viewport.
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: "white",
    "::backdrop": { backgroundColor: "transparent" },
  },
  returning: { display: "block", zIndex: 100, pointerEvents: "none" },
  shade: { position: "absolute", inset: 0, backgroundColor: "#08090a" },
  image: {
    position: "absolute",
    display: "block",
    maxWidth: "none",
    maxHeight: "none",
    objectFit: "contain",
    pointerEvents: "none",
    transformOrigin: "50% 50%",
  },
  tools: {
    position: "absolute",
    display: "flex",
    justifyContent: "space-between",
    top: "calc(env(safe-area-inset-top) + 10px)",
    left: "calc(env(safe-area-inset-left) + 16px)",
    right: "calc(env(safe-area-inset-right) + 16px)",
    pointerEvents: "none",
    opacity: 1,
    transition: "opacity 140ms",
  },
  control: {
    pointerEvents: "auto",
    padding: 0,
    backgroundColor: { default: "#3235389c", ":active": "#ffffff36" },
    color: "white",
    border: "1px solid #ffffff20",
    borderRadius: "50%",
    display: "grid",
    placeItems: "center",
    height: 44,
    width: 44,
    backdropFilter: "blur(12px)",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": "2px solid white" },
    outlineOffset: 3,
    transitionDuration: d.instant,
    transform: { default: "none", ":active": "scale(.95)" },
  },
});

// Keep the lightbox alive only through its return to the originating image.
// A separate object URL survives scroll virtualization of the original widget.
export function Lightbox({ photo, dismiss }: { photo?: Photo; dismiss: () => void }) {
  const [last, retain] = useState(photo);
  if (photo && last !== photo) retain(photo);
  const active = photo ?? last;
  const panel = useRef<HTMLDialogElement>(null),
    img = useRef<HTMLImageElement>(null),
    shade = useRef<HTMLDivElement>(null),
    tools = useRef<HTMLDivElement>(null);
  const motion = useRef<ReturnType<typeof imageMotion> | undefined>(undefined);
  const [zoomed, showZoom] = useState(false);
  useLayoutEffect(() => {
    if (!active || !panel.current) return;
    const root = panel.current,
      image = img.current!;
    const url = URL.createObjectURL(active.blob);
    image.src = url;
    root.showModal();
    root.focus({ preventScroll: true });
    const controller = imageMotion({
      root,
      source: active.source,
      origin: active.origin,
      image,
      shade: shade.current!,
      tools: tools.current!,
      dismiss,
      zoomed: showZoom,
    });
    motion.current = controller;
    return () => {
      controller.dispose();
      motion.current = undefined;
      root.close();
      URL.revokeObjectURL(url);
    };
  }, [active, dismiss]);
  useLayoutEffect(() => {
    if (photo || !last) return;
    // Release the modal focus trap on the same frame as dismissal. Keep
    // only the inert image surface alive for its flight back to the source.
    panel.current?.close();
    motion.current?.close(() => retain(undefined));
  }, [photo, last]);
  if (!active) return null;
  return (
    <dialog
      {...stylex.props(s.stage, !photo && s.returning)}
      inert={!photo}
      ref={panel}
      tabIndex={-1}
      data-lightbox=""
      aria-label={active.name}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <div {...stylex.props(s.shade)} ref={shade} />
      <img {...stylex.props(s.image)} ref={img} alt={active.source.alt} draggable={false} />
      <div {...stylex.props(s.tools)} ref={tools}>
        <button {...stylex.props(s.control)} aria-label="Close image" onClick={dismiss}>
          <X size={21} />
        </button>
        <button
          {...stylex.props(s.control)}
          aria-label={zoomed ? "Fit image" : "Zoom in"}
          onClick={() => motion.current?.zoom()}
        >
          {zoomed ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
        </button>
      </div>
    </dialog>
  );
}
