import { Check, Copy, Download, Share, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  drawPassage,
  drawBackground,
  frameMask,
  framePassage,
  backgrounds,
  plain,
  words,
  type Excerpt,
} from "./passageImage";
import glassURL from "./artwork/glass.webp";
import "./share-passage.css";

const paperName = (paper: string | HTMLImageElement) =>
  typeof paper === "string" ? paper : "Glass";

export type Sharing = {
  exact: string;
  context?: () => Promise<Excerpt[]>;
};

export function SharePassage({
  source,
  close,
}: {
  source: Sharing;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const quote = useRef<HTMLCanvasElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [glass, setGlass] = useState<HTMLImageElement>();
  const papers = useMemo(
    () => (glass ? [...backgrounds, glass] : backgrounds),
    [glass],
  );
  useEffect(() => {
    const image = new Image();
    image.src = glassURL;
    void image.decode().then(
      () => setGlass(image),
      () => {},
    );
  }, []);
  const [index, setIndex] = useState(0);
  const [moving, setMoving] = useState(false);
  const [items, setItems] = useState(() => [plain(source.exact)]);
  const [selected, select] = useState(0);
  const item = items[selected]!;
  const [file, setFile] = useState<File | null>();
  const [native, setNative] = useState(false);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(!!source.context);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!source.context) return;
    let live = true;
    source
      .context()
      .then((more) => {
        if (live && more.length) setItems(more);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setPending(false);
      });
    return () => {
      live = false;
    };
  }, [source]);
  useLayoutEffect(() => {
    const rail = track.current!;
    const plain = quote.current!;
    const viewport = plain.closest<HTMLElement>(".passage-paper")!;
    viewport.scrollTop = 0;
    try {
      if (!drawPassage(plain, item)) {
        setFile(null);
        return;
      }
      viewport.style.aspectRatio = plain.width + "/" + plain.height;
      const mask = frameMask(plain);
      viewport.style.borderRadius = mask.outer;
      plain.style.clipPath = mask.inner;
      // Only the textures move. They fill the same frame for every excerpt.
      rail.querySelectorAll("canvas").forEach((canvas, i) => {
        const paper = papers[i]!;
        if (paper !== "Plain") drawBackground(canvas, paper);
      });
      rail.dataset.ready = "true";
    } catch {
      setFile(null);
    }
    return () => {
      delete rail.dataset.ready;
    };
  }, [item, papers]);

  useLayoutEffect(() => {
    let live = true;
    setStatus("");
    const rail = track.current!;
    if (!rail.dataset.ready) return;
    setFile(undefined);
    if (moving) return;
    try {
      const plain = quote.current!;
      const paper = papers[index]!;
      const el = paper === "Plain" ? plain : framePassage(plain, paper);
      el.toBlob((blob) => {
        if (!live) return;
        const image =
          blob && new File([blob], "passage.png", { type: "image/png" });
        setFile(image);
        setNative(!!image && !!navigator.canShare?.({ files: [image] }));
      });
    } catch {
      setFile(null);
    }
    return () => {
      live = false;
    };
  }, [item, index, moving, papers]);

  function choose(i: number) {
    const rail = track.current!;
    const delta =
      rail.children[i]!.getBoundingClientRect().left -
      rail.getBoundingClientRect().left;
    if (Math.abs(delta) < 1) return;
    setMoving(true);
    // Absolute targets let a second tap advance past an unfinished snap.
    rail.scrollTo({
      left: rail.scrollLeft + delta,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  async function send() {
    if (!file || moving) return;
    if (native) {
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        if ((error as Error).name !== "AbortError")
          setStatus("Could not share the image.");
      }
    } else {
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(words(item));
      setStatus("Copied");
    } catch {
      setStatus("Could not copy text.");
    }
  }
  function dismiss() {
    const el = dialog.current!;
    if (el.hasAttribute("data-exit")) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return close();
    el.setAttribute("data-exit", "");
    void Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(
      close,
    );
  }
  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Share passage"
      className="share-passage"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div>
        <div className="passage-title">
          <h2>Share passage</h2>
          <button onClick={dismiss} aria-label="Close">
            <X size={19} />
          </button>
        </div>
        <div className="passage-paper" hidden={file === null}>
          <div className="passage-layout">
            <div
              className="passage-backgrounds"
              aria-hidden="true"
              ref={track}
              onScroll={({ currentTarget: rail }) => {
                if (!rail.clientWidth) return;
                const page = Math.max(
                  0,
                  Math.min(
                    papers.length - 1,
                    Math.round(rail.scrollLeft / rail.clientWidth),
                  ),
                );
                setIndex(page);
                const offset =
                  rail.children[page]!.getBoundingClientRect().left -
                  rail.getBoundingClientRect().left;
                setMoving(Math.abs(offset) >= 1);
              }}
            >
              {papers.map((paper, i) => (
                <canvas
                  key={paperName(paper)}
                  width={i ? 900 : 1}
                  height={i ? 650 : 1}
                />
              ))}
            </div>
            <div
              className="passage-card"
              data-framed={index !== 0 || moving || undefined}
            >
              <canvas
                ref={quote}
                aria-hidden="false"
                aria-label={words(item)}
                role="img"
              />
            </div>
          </div>
        </div>
        {file === null ? (
          <p className="passage-fallback">{words(item)}</p>
        ) : (
          <div
            role="group"
            aria-label="Background"
            className="passage-dots"
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const next = index + (e.key === "ArrowRight" ? 1 : -1);
              if (!papers[next]) return;
              e.currentTarget.querySelectorAll("button")[next]?.focus();
              choose(next);
            }}
          >
            {papers.map((paper, i) => (
              <button
                key={paperName(paper)}
                aria-label={paperName(paper) + " background"}
                title={paperName(paper)}
                aria-pressed={index === i}
                onClick={() => choose(i)}
              />
            ))}
          </div>
        )}
        {items.length > 1 && (
          <div
            role="group"
            aria-label="Include in image"
            className="passage-length"
          >
            <i
              style={{
                width: 100 / items.length + "%",
                transform: "translateX(" + 100 * selected + "%)",
              }}
            />
            {items.map(({ name }, i) => (
              <button
                key={name}
                aria-pressed={i === selected}
                onClick={() => select(i)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <div className="passage-send">
          <button onClick={copy}>
            {status === "Copied" ? <Check size={16} /> : <Copy size={16} />}
            {status === "Copied" ? "Copied" : "Copy text"}
          </button>
          <button
            disabled={!file || moving}
            aria-busy={file === undefined}
            onClick={send}
          >
            {native ? <Share size={17} /> : <Download size={17} />}
            {native ? "Share image" : "Save image"}
          </button>
        </div>
        <div role="status">
          {status === "Copied"
            ? ""
            : status ||
              (file === null
                ? "Image unavailable. Copy the full text instead."
                : pending
                  ? "Finding context…"
                  : "")}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
