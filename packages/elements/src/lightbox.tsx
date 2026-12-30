import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { bindImageGestures, MAX_ZOOM } from "./lightbox-gestures";
import { lightboxMotion, type LightboxMotion } from "./lightbox-motion";
import "./lightbox.css";

export interface LightboxSelection {
  src: string;
  alt: string;
  origin: HTMLImageElement;
  onClose(): void;
}

interface LightboxProps {
  src: string | null;
  loading?: boolean;
  /** Start on the viewer and quietly return to the source after dismissal. */
  focusViewer?: boolean;
  resolveOrigin?: () => HTMLImageElement | undefined;
  alt: string;
  caption?: string;
  origin?: HTMLImageElement;
  onClose(): void;
  gallery?: {
    index: number;
    count: number;
    previous: string | null;
    next: string | null;
    loop?: boolean;
    onStep: (direction: number) => void;
  };
}

// Native restoration can inherit the last keyboard ring after a tap.
// Suppress only this return. The next Tab visit uses the normal outline.
function returnToImage(target?: HTMLImageElement) {
  if (!target?.isConnected) return;
  target.focus({ preventScroll: true });
  if (target !== document.activeElement) return;
  target.setAttribute("data-lightbox-return", "");
  const clear = () => target.removeAttribute("data-lightbox-return");
  target.addEventListener("blur", clear, { once: true });
}

/** A modal viewer for an original image. The caller owns the URL and its lifetime. */
export function Lightbox({
  src,
  alt,
  caption,
  origin,
  resolveOrigin,
  loading,
  focusViewer = false,
  onClose,
  gallery,
}: LightboxProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const motion = useRef<LightboxMotion | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const gestures = useRef<ReturnType<typeof bindImageGestures> | null>(null);
  const [zoom, setZoom] = useState(1);
  const label = gallery ? "Image " + (gallery.index + 1) + " of " + gallery.count : alt || "Image";
  const index = gallery?.index ?? 0;
  const hasGallery = !!gallery;
  const canStep = (by: number) =>
    !!gallery && !!by && (gallery.loop === true || (index + by >= 0 && index + by < gallery.count));
  const actions = useRef({ onClose, gallery, origin, resolveOrigin, canStep });
  useLayoutEffect(() => {
    actions.current = { onClose, gallery, origin, resolveOrigin, canStep };
  });

  useLayoutEffect(() => {
    const node = dialog.current!;
    // Chromium can focus Close even with autofocus on the dialog. Keep
    // controls out of initial focus selection, then let Tab reach Close.
    if (focusViewer) chrome.current!.inert = true;
    node.showModal();
    if (focusViewer) chrome.current!.inert = false;
    let dismissed = false;
    const controller = lightboxMotion(
      stage.current!,
      track.current!,
      shade.current!,
      chrome.current!,
      () => actions.current.resolveOrigin?.() ?? actions.current.origin,
      () => {
        dismissed = true;
        actions.current.onClose();
      },
    );
    motion.current = controller;
    return () => {
      controller.destroy();
      node.close();
      if (focusViewer && dismissed) {
        const { origin, resolveOrigin } = actions.current;
        returnToImage(resolveOrigin?.() ?? origin);
      }
    };
  }, [focusViewer]);

  useLayoutEffect(() => {
    const controller = motion.current!;
    const leave = controller.enter(image.current!);
    const binding = bindImageGestures(
      stage.current!,
      image.current!,
      setZoom,
      controller,
      hasGallery
        ? {
            canStep: (by) => actions.current.canStep(by),
            onStep: (by) => actions.current.gallery?.onStep(by),
          }
        : undefined,
    );
    gestures.current = binding;
    return () => {
      leave();
      binding.destroy();
    };
  }, [index, hasGallery, focusViewer]);

  function dismiss() {
    if (image.current) motion.current?.close(image.current);
  }

  function slide(by: number, url: string | null | undefined) {
    const active = by === 0;
    if (!active && !canStep(by)) return null;
    return (
      <div
        key={index + by}
        className="wb-lightbox-slide"
        aria-hidden={!active}
        data-current={active ? "" : undefined}
        style={{
          transform: `translate3d(calc(${by * 100}% + ${by * 16}px),0,0)`,
        }}
      >
        <img
          ref={active ? image : undefined}
          alt={active ? alt : ""}
          src={url || undefined}
          referrerPolicy="no-referrer"
          draggable={false}
        />
        {!url && active && (
          <span role="status">{loading ? "Loading image…" : "Image unavailable"}</span>
        )}
      </div>
    );
  }

  return createPortal(
    <dialog
      ref={dialog}
      role="dialog"
      className="wb-lightbox"
      data-focus-viewer={focusViewer || undefined}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) dismiss();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (!event.metaKey && !event.ctrlKey && !event.altKey && gestures.current?.key(event.key))
          event.preventDefault();
      }}
    >
      <div ref={shade} className="wb-lightbox-shade" />
      <div ref={stage} className="wb-lightbox-stage" data-zoomed={zoom > 1}>
        <div ref={track} className="wb-lightbox-track">
          {slide(0, src)}
          {slide(-1, gallery?.previous)}
          {slide(1, gallery?.next)}
        </div>
      </div>
      <div ref={chrome} className="wb-lightbox-chrome">
        <div className="wb-lightbox-top">
          {gallery && (
            <span aria-live="polite">
              {gallery.index + 1} of {gallery.count}
            </span>
          )}
          {<Control name="Close" path="M6 6l12 12M18 6 6 18" action={dismiss} />}
        </div>
        <div className="wb-lightbox-bottom">
          {caption && <div className="wb-lightbox-caption">{caption}</div>}
          <div className="wb-lightbox-controls">
            {gallery && (
              <Control
                name="Previous image"
                path="M15 5l-7 7 7 7"
                action={() => gestures.current?.step(-1)}
                disabled={!canStep(-1)}
              />
            )}
            {
              <Control
                name="Zoom out"
                path="M5 12h14"
                action={() => gestures.current?.key("-")}
                disabled={zoom <= 1}
              />
            }
            <button
              type="button"
              aria-label="Reset zoom"
              title="Reset zoom"
              onClick={() => gestures.current?.key("0")}
            >
              <output>{Math.round(zoom * 100)}%</output>
            </button>
            {
              <Control
                name="Zoom in"
                path="M5 12h14M12 5v14"
                action={() => gestures.current?.key("+")}
                disabled={zoom >= MAX_ZOOM}
              />
            }
            {gallery && (
              <Control
                name="Next image"
                path="M9 5l7 7-7 7"
                action={() => gestures.current?.step(1)}
                disabled={!canStep(1)}
              />
            )}
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

/** Delegate to marked images so replacing a page on rotation keeps the viewer open. */
export function useImageLightbox(
  render: (selection: LightboxSelection) => ReactNode = (props) => <Lightbox {...props} />,
) {
  const [selected, select] = useState<Omit<LightboxSelection, "onClose">>();
  function open(event: MouseEvent | KeyboardEvent) {
    const target = event.target;
    if (
      event.defaultPrevented ||
      !(target instanceof HTMLImageElement) ||
      !target.hasAttribute("data-lightbox") ||
      !target.naturalWidth
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    select({
      src: target.currentSrc || target.src,
      alt: target.alt || "Image",
      origin: target,
    });
  }
  return {
    events: {
      onClick: open,
      onKeyDown(event: KeyboardEvent) {
        if (event.key === "Enter" || event.key === " ") open(event);
      },
    },
    viewer: selected && render({ ...selected, onClose: () => select(undefined) }),
  };
}

function Control({
  name,
  path,
  action,
  disabled = false,
}: {
  name: string;
  path: string;
  action: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" aria-label={name} title={name} onClick={action} disabled={disabled}>
      <svg
        viewBox="0 0 24 24"
        width="21"
        height="21"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={path} />
      </svg>
    </button>
  );
}
