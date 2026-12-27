// Only the hovered link tracks motion. Allow a little hand movement without
// treating a slow sweep across a large cover as intent to open it.
export function prefetchOnDwell(
  link: HTMLAnchorElement,
  start: Pick<PointerEvent, "clientX" | "clientY">,
  prefetch: () => void,
) {
  const delay = 320;
  const controller = new AbortController();
  const { signal } = controller;
  let { clientX: x, clientY: y } = start;
  let timer = window.setTimeout(finish, delay);

  function cancel() {
    window.clearTimeout(timer);
    controller.abort();
  }

  function finish() {
    cancel();
    if (link.isConnected && !document.hidden && !document.querySelector('[role="menu"]'))
      prefetch();
  }

  link.addEventListener(
    "pointermove",
    (event) => {
      if (Math.abs(event.clientX - x) <= 4 && Math.abs(event.clientY - y) <= 4) return;
      x = event.clientX;
      y = event.clientY;
      window.clearTimeout(timer);
      timer = window.setTimeout(finish, delay);
    },
    { passive: true, signal },
  );
  link.addEventListener("pointerleave", cancel, { signal });
  link.addEventListener("pointercancel", cancel, { signal });
  window.addEventListener("pointerdown", cancel, { capture: true, signal });
  window.addEventListener("contextmenu", cancel, { capture: true, signal });
  window.addEventListener("scroll", cancel, { capture: true, passive: true, signal });
  window.addEventListener("blur", cancel, { signal });
}
