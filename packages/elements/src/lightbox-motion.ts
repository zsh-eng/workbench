import { SPRINGS, springCurve } from "./spring";

/** The track owns horizontal paging. Only its active image zooms or leaves
 * the track, so a pull can finish at the source without moving its siblings. */
export function lightboxMotion(
  stage: HTMLElement,
  track: HTMLElement,
  shade: HTMLElement,
  chrome: HTMLElement,
  origin: () => HTMLImageElement | undefined,
  onClose: () => void,
) {
  const reduced = !stage.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ease = "cubic-bezier(.2,.75,.22,1)";
  const settle = springCurve(SPRINGS.snappy, 120);
  let hidden: HTMLImageElement | undefined;
  let opacity = "";
  let closing = false;
  let opening = true;
  let travel: Animation | undefined;
  let arrival: { offset: number; speed: number } | undefined;
  let wheelDistance = 0;
  let wheelTime = -Infinity;
  let wheelStepped = false;

  function conceal(node?: HTMLImageElement) {
    if (node === hidden) return;
    if (hidden) hidden.style.opacity = opacity;
    hidden = node;
    if (node) {
      opacity = node.style.opacity;
      node.style.opacity = "0";
    }
  }

  // The EPUB image box may contain empty space (object-fit: contain).
  // Measure the fitted pixels, even if the preview moved during rotation.
  function destination(image: HTMLImageElement) {
    const node = origin();
    if (!node?.isConnected || !image.naturalWidth) return;
    const box = node.getBoundingClientRect();
    const view = stage.getBoundingClientRect();
    if (
      !box.width ||
      !box.height ||
      !image.offsetWidth ||
      !image.offsetHeight ||
      box.bottom <= 0 ||
      box.top >= innerHeight ||
      box.right <= 0 ||
      box.left >= innerWidth
    )
      return;
    const x = box.left + box.width / 2 - view.left - view.width / 2;
    const y = box.top + box.height / 2 - view.top - view.height / 2;
    const scale = Math.min(box.width / image.offsetWidth, box.height / image.offsetHeight);
    conceal(node);
    return {
      transform: `translate3d(${x}px,${y}px,0) scale(${scale})`,
      same: node.currentSrc === image.currentSrc,
    };
  }

  function fade(layer: HTMLElement, value: number, duration = 200) {
    const from = getComputedStyle(layer).opacity;
    if (!reduced) layer.getAnimations().forEach((a) => a.cancel());
    layer.style.opacity = String(value);
    if (!reduced)
      layer.animate([{ opacity: from }, { opacity: value }], {
        duration,
        easing: ease,
      });
  }

  function reveal(image: HTMLImageElement) {
    if (!opening || closing || !image.naturalWidth) return;
    opening = false;
    const target = destination(image);
    if (!reduced && target) {
      image.animate([{ transform: target.transform }, { transform: "none" }], {
        duration: 280,
        easing: ease,
      });
    }
  }

  // Only take over a running animation once a drag commits to its axis.
  // A new touch alone must not snap a returning image to the centre.
  function beginPull(image: HTMLImageElement) {
    const start = new DOMMatrix(getComputedStyle(image).transform);
    const darkness = Number(getComputedStyle(shade).opacity);
    const controls = Number(getComputedStyle(chrome).opacity);
    const distance = Math.min(320, innerHeight * 0.42);
    interact(image);
    return (x: number, y: number) => {
      const progress = Math.min(1, Math.abs(y) / distance);
      const scale = start.a + (0.76 - start.a) * progress;
      const tx = start.e + x * 0.76;
      const ty = start.f + y / (1 + Math.abs(y) / 800);
      image.style.transform = `translate3d(${tx}px,${ty}px,0) scale(${scale})`;
      shade.style.opacity = String(darkness * (1 - progress * 0.94));
      chrome.style.opacity = String(controls * Math.max(0, 1 - progress * 4));
    };
  }

  function interact(image: HTMLImageElement) {
    opening = false;
    if (!reduced) {
      image.getAnimations().forEach((a) => a.cancel());
      for (const layer of [shade, chrome]) layer.getAnimations().forEach((a) => a.cancel());
    }
    conceal(origin());
  }

  function restore(image: HTMLImageElement) {
    const from = image.style.transform;
    image.style.transform = "none";
    if (!reduced)
      image.animate([{ transform: from }, { transform: "none" }], {
        duration: settle.duration,
        easing: settle.easing,
      });
    fade(shade, 1);
    fade(chrome, 1);
  }

  // Include the slide's native scroll position and any in-flight animation.
  function frame(image: HTMLImageElement) {
    const rect = image.getBoundingClientRect();
    const view = stage.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2 - view.left - view.width / 2,
      y: rect.top + rect.height / 2 - view.top - view.height / 2,
      scale: rect.width / image.offsetWidth,
    };
  }

  function resetSlide(image: HTMLImageElement) {
    const slide = image.parentElement!;
    slide.removeAttribute("data-scroll");
    slide.style.gridTemplate = "";
  }

  function beginZoom(image: HTMLImageElement) {
    const from = frame(image);
    interact(image);
    if (reduced || !image.offsetWidth) return;
    return () => {
      const to = frame(image);
      const transform = `translate3d(${from.x - to.x}px,${from.y - to.y}px,0) scale(${from.scale})`;
      image.animate([{ transform }, { transform: image.style.transform }], {
        duration: 190,
        easing: "cubic-bezier(.2,.75,.25,1)",
      });
    };
  }

  function close(image: HTMLImageElement) {
    if (closing) return;
    closing = true;
    if (reduced) {
      onClose();
      return;
    }
    const target = destination(image);
    // Freeze both layers at the presented frame, including an interrupted
    // zoom or page settle. Never reset to the centred picture on release.
    const { x, y, scale } = frame(image);
    travel?.cancel();
    track.style.transform = "none";
    image.getAnimations().forEach((a) => a.cancel());
    resetSlide(image);
    const from = `translate3d(${x}px,${y}px,0) scale(${scale || 1})`;
    const duration = target ? 280 : 170;
    fade(chrome, 0, 105);
    fade(shade, 0, duration);
    if (target && !target.same) conceal();
    const animation = image.animate(
      [
        { transform: from, opacity: 1 },
        { transform: target?.transform ?? from, opacity: target?.same ? 1 : 0 },
      ],
      { duration, easing: ease, fill: "forwards" },
    );
    animation.onfinish = onClose;
  }

  function slide(x: number) {
    track.style.transform = `translate3d(${x}px,0,0)`;
  }
  function settleTrack(from: number, speed = 0) {
    travel?.cancel();
    slide(0);
    if (!from || reduced) return;
    // Carry release velocity into the spring. A small remaining distance
    // must not turn a quick flick into an overshoot.
    const velocity = Math.max(-5, Math.min(22, (-speed * 1000) / from));
    const { duration, easing } = springCurve(SPRINGS.snappy, Math.abs(from), {
      velocity,
    });
    travel = track.animate(
      [{ transform: `translate3d(${from}px,0,0)` }, { transform: "translate3d(0,0,0)" }],
      { duration, easing },
    );
  }
  function catchTrack() {
    if (!travel || travel.playState !== "running") return 0;
    const x = new DOMMatrix(getComputedStyle(track).transform).m41;
    travel.cancel();
    slide(x);
    return x;
  }

  if (!reduced) {
    for (const layer of [shade, chrome])
      layer.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 230,
        easing: ease,
      });
  }

  return {
    get closing() {
      return closing;
    },
    beginPull,
    beginZoom,
    resetSlide,
    restore,
    close,
    slide,
    settleTrack,
    catchTrack,
    // One trackpad gesture can outlive several renders of the active slide.
    wheelStep(dx: number, time: number) {
      if (time - wheelTime > 145) {
        wheelDistance = 0;
        wheelStepped = false;
      }
      wheelTime = time;
      wheelDistance += dx;
      if (wheelStepped || Math.abs(wheelDistance) < 36) return 0;
      wheelStepped = true;
      return Math.sign(wheelDistance);
    },
    preparePage(offset: number, speed: number) {
      arrival = { offset, speed };
    },
    enter(image: HTMLImageElement) {
      if (arrival) {
        settleTrack(arrival.offset, arrival.speed);
        arrival = undefined;
      }
      if (!opening) conceal(origin());
      const load = () => reveal(image);
      image.addEventListener("load", load);
      load();
      return () => {
        image.removeEventListener("load", load);
        // A neighbouring slide can stay mounted through a gallery step.
        if (!reduced) image.getAnimations().forEach((a) => a.cancel());
      };
    },
    interact,
    destroy() {
      conceal();
      travel?.cancel();
    },
  };
}
export type LightboxMotion = ReturnType<typeof lightboxMotion>;
