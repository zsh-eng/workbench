import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import "../reader/reading-prompt.css";
import "./jacket-flight.css";

/** Same grid and safe area as the reading prompt. Move one copy of the
 * closed cover while the sheet slides away and the Reader mounts. */
export function JacketFlight({ from, onLand }: { from: HTMLCanvasElement; onLand: () => void }) {
  const book = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const node = book.current!;
    node.getContext("2d")!.drawImage(from, 0, 0);
    const start = from.getBoundingClientRect();
    const end = node.getBoundingClientRect();
    const dx = start.left - end.left + (start.width - end.width) / 2;
    const dy = start.top - end.top + (start.height - end.height) / 2;
    const glide = node.animate(
      [
        { transform: `translate(${dx}px,${dy}px) scale(${start.width / end.width})` },
        { transform: "none" },
      ],
      { duration: 440, easing: "cubic-bezier(.32,0,.22,1)" },
    );
    glide.onfinish = onLand;
    return () => glide.cancel();
  }, [from, onLand]);

  return createPortal(
    <div
      data-arrival-flight=""
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 z-[60] px-3"
      style={{ bottom: "max(env(safe-area-inset-bottom), 0.75rem)" }}
    >
      <div className="reading-prompt">
        <canvas
          ref={book}
          className="reading-volume reading-prompt-art"
          width={from.width}
          height={from.height}
        />
      </div>
    </div>,
    document.body,
  );
}
