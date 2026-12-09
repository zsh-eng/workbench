import {
  SPRINGS,
  settleTime,
  springDisplacement,
  type Spring,
} from "@workbench/elements/spring";

/**
 * Flies a lightweight GPU-composited pill of saved words from the composer
 * into the confirmation mark along a curved dual-spring arc, fading smoothly
 * as the checkmark circle takes over with zero layout thrash or overlap flash.
 * Returns a cancel.
 */
export function flyWords(
  from: { rect: DOMRect; text: string },
  target: HTMLElement,
  onArrive: () => void,
): () => void {
  let ghost: HTMLDivElement | null = null;
  let landing = 0;
  let arrived = false;
  const finishArrive = () => {
    if (arrived) return;
    arrived = true;
    onArrive();
  };
  // The island settles its place in this frame; measure the mark after it.
  const frame = requestAnimationFrame(() => {
    const rawTo = target.getBoundingClientRect();
    const box = from.rect;
    if (!rawTo.width || !box.width) return finishArrive();

    // Compensate for any in-flight entrance translateY on the outer island wrapper
    // so the ghost lands at the mark's true settled position, never 16px below it.
    let entranceOffsetY = 0;
    const islandWrapper = target.closest<HTMLElement>("[data-notes-island]");
    if (islandWrapper) {
      const transform = getComputedStyle(islandWrapper).transform;
      if (transform && transform !== "none") {
        const matrix = new DOMMatrixReadOnly(transform);
        entranceOffsetY = matrix.m42;
      }
    }

    const toCenterX = rawTo.left + rawTo.width / 2;
    const toCenterY = rawTo.top - entranceOffsetY + rawTo.height / 2;

    const pillWidth = Math.min(Math.max(box.width, 84), 240);
    const pillHeight = 36;
    const startLeft = box.left;
    const startTop = box.top + Math.max(0, box.height - pillHeight);
    const startCenterX = startLeft + pillWidth / 2;
    const startCenterY = startTop + pillHeight / 2;

    ghost = document.createElement("div");
    ghost.setAttribute("aria-hidden", "true");
    ghost.setAttribute("data-feedback-flight", "");
    ghost.textContent = from.text.slice(0, 120);
    Object.assign(ghost.style, {
      position: "fixed",
      left: `${startLeft}px`,
      top: `${startTop}px`,
      width: `${pillWidth}px`,
      height: `${pillHeight}px`,
      zIndex: "60",
      pointerEvents: "none",
      overflow: "hidden",
      boxSizing: "border-box",
      display: "block",
      padding: "0 14px",
      borderRadius: "9999px",
      background: "var(--popover)",
      color: "var(--popover-foreground)",
      boxShadow:
        "0 0 0 0.5px color-mix(in srgb, var(--foreground) 10%, transparent), 0 6px 20px rgb(0 0 0 / 0.08)",
      fontSize: "14px",
      lineHeight: `${pillHeight}px`,
      whiteSpace: "nowrap",
      textOverflow: "ellipsis",
      transformOrigin: "center center",
      willChange: "transform, opacity",
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(ghost);

    const dx = toCenterX - startCenterX;
    const dy = toCenterY - startCenterY;
    const endScaleX = Math.max(0.14, rawTo.width / pillWidth);
    const endScaleY = Math.max(0.5, rawTo.height / pillHeight);

    // Dual-spring curved path: vertical drop settles faster than horizontal glide.
    const across = SPRINGS.sheet;
    const down = SPRINGS.snappy;
    const seconds = Math.min(
      0.36,
      Math.max(0.24, settleTime(across, Math.hypot(dx, dy))),
    );
    const steps = Math.ceil(seconds * 60);
    const keyframes: Keyframe[] = [];
    for (let i = 0; i <= steps; i++) {
      const progress = i / steps;
      const t = progress * seconds;
      const x = 1 - springDisplacement(across, t);
      const y = 1 - springDisplacement(down, t);
      const shrink = Math.min(1, 1 - springDisplacement(down, t));
      const sx = 1 + (endScaleX - 1) * shrink;
      const sy = 1 + (endScaleY - 1) * shrink;
      // Smoothly dissolve out right as the real checkmark mark pops in at ~68%
      // so there is never a double-circle overlap or color snap.
      const opacity =
        progress < 0.52 ? 1 : Math.max(0, 1 - (progress - 0.52) / 0.34);
      keyframes.push({
        transform: `translate3d(${dx * x}px, ${dy * y}px, 0) scale(${sx}, ${sy})`,
        opacity,
      });
    }
    const flight = ghost.animate(keyframes, {
      duration: seconds * 1000,
      easing: "linear",
      fill: "forwards",
    });
    landing = window.setTimeout(
      finishArrive,
      Math.round(seconds * 1000 * 0.65),
    );
    void flight.finished.then(() => ghost?.remove()).catch(() => {});
  });
  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(landing);
    ghost?.remove();
  };
}

/**
 * A pill that grows out of a control, says its word and folds back into
 * it, as the Dynamic Island does around the camera. It opens on a spring
 * with a little give and closes on a quicker one. The pill is decoration:
 * announce the word elsewhere. Returns a cancel.
 */
export function morphPill(
  source: HTMLElement,
  label: string,
  { hold = 900 }: { hold?: number } = {},
): () => void {
  const from = source.getBoundingClientRect();
  const pill = document.createElement("div");
  pill.setAttribute("aria-hidden", "true");
  const words = document.createElement("span");
  words.textContent = label;
  pill.appendChild(words);
  Object.assign(pill.style, {
    position: "fixed",
    zIndex: "60",
    pointerEvents: "none",
    boxSizing: "border-box",
    display: "grid",
    placeItems: "center",
    overflow: "hidden",
    whiteSpace: "nowrap",
    fontSize: "13px",
    fontWeight: "500",
    background: "var(--foreground)",
    color: "var(--background)",
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    borderRadius: `${Math.min(from.width, from.height) / 2}px`,
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(pill);
  const width = words.offsetWidth + 30;
  const height = 34;
  const left = Math.min(
    Math.max(8, from.left + from.width / 2 - width / 2),
    innerWidth - width - 8,
  );
  const top = Math.max(8, from.top - height - 10);
  const shape = (p: number, q: number) => ({
    left: `${from.left + (left - from.left) * p}px`,
    top: `${from.top + (top - from.top) * q}px`,
    width: `${from.width + (width - from.width) * p}px`,
    height: `${from.height + (height - from.height) * q}px`,
    borderRadius: `${(from.height + (height - from.height) * q) / 2}px`,
  });
  const frames = (
    spring: Spring,
    there: boolean,
  ): { keyframes: Keyframe[]; duration: number } => {
    const seconds = settleTime(spring, Math.max(width, 60));
    const steps = Math.ceil(seconds * 60);
    const keyframes: Keyframe[] = [];
    for (let i = 0; i <= steps; i++) {
      const p = 1 - springDisplacement(spring, (i / steps) * seconds);
      const k = there ? p : 1 - p;
      keyframes.push(shape(k, Math.min(1, k * 1.15)));
    }
    return { keyframes, duration: seconds * 1000 };
  };
  const open = frames(SPRINGS.morph, true);
  const close = frames(SPRINGS.snappy, false);
  const animations: Animation[] = [];
  animations.push(
    pill.animate(open.keyframes, {
      duration: open.duration,
      easing: "linear",
      fill: "forwards",
    }),
    words.animate([{ opacity: 0, filter: "blur(3px)" }, { opacity: 1 }], {
      duration: 180,
      delay: open.duration * 0.35,
      easing: "ease-out",
      fill: "backwards",
    }),
  );
  const timer = window.setTimeout(() => {
    animations.push(
      words.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 120,
        fill: "forwards",
      }),
      pill.animate(close.keyframes, {
        duration: close.duration,
        easing: "linear",
        fill: "forwards",
      }),
      pill.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 120,
        delay: close.duration * 0.6,
        fill: "forwards",
      }),
    );
    void animations
      .at(-1)!
      .finished.then(() => pill.remove())
      .catch(() => {});
  }, open.duration + hold);
  return () => {
    window.clearTimeout(timer);
    for (const animation of animations) animation.cancel();
    pill.remove();
  };
}
