// Icon buttons already have accessible names. A single hint per document
// keeps the discovery delay out of the way while traversing a control group.

export function installHints(doc: Document) {
  const root = doc.defaultView!;
  const tip = doc.createElement("div");
  tip.className = "workspace-hint";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("popover", "manual");
  const events = new AbortController();
  const capture = { capture: true, signal: events.signal };
  let timer: number | undefined, idle: number | undefined;
  let current: HTMLElement | undefined;
  let group: Element | null = null;
  let until = 0;

  const watch = new ResizeObserver(() => {
    if (current && (!current.isConnected || !current.getClientRects().length)) reset();
  });
  function dismiss() {
    watch.disconnect();
    root.clearTimeout(timer);
    root.clearTimeout(idle);
    current = undefined;
    if (tip.isConnected) tip.remove();
  }
  function reset() {
    dismiss();
    group = null;
    until = 0;
  }
  function leave() {
    if (tip.isConnected) until = performance.now() + 460;
    root.clearTimeout(timer);
    root.clearTimeout(idle);
    // Keep the hint available when crossing the small gap above the button.
    if (tip.isConnected) idle = root.setTimeout(dismiss, 100);
    else dismiss();
  }
  function show(button: HTMLElement, container: Element | null) {
    const hint = button.dataset.hint;
    if (
      !hint ||
      !button.matches(":enabled, a[href]") ||
      !button.isConnected ||
      button.closest("[inert],[hidden]")
    )
      return reset();
    const rect = button.getBoundingClientRect();
    if (!rect.width || !rect.height) return reset();
    watch.observe(button);
    const keys = button.dataset.keys;
    tip.textContent = hint;
    if (keys) {
      const k = doc.createElement("kbd");
      k.textContent = keys;
      tip.append(k);
    }
    (button.closest("dialog[open]") ?? doc.body).append(tip);
    tip.showPopover?.();
    const { width, height } = tip.getBoundingClientRect();
    const pad = 8,
      edge = doc.documentElement.clientWidth - width - pad;
    const left = Math.max(pad, Math.min(edge, rect.x + (rect.width - width) / 2));
    const below = rect.bottom + 6;
    const top =
      below + height + pad < root.innerHeight ? below : Math.max(pad, rect.y - height - 6);
    tip.style.left = Math.round(left) + "px";
    tip.style.top = Math.round(top) + "px";
    group = container;
  }
  function enter(button: HTMLElement) {
    root.clearTimeout(idle);
    if (button === current) return;
    const parent =
      button.closest("[data-hints],header,[role=group],[role=toolbar]") ?? button.parentElement;
    const warm = !!parent && parent === group && (tip.isConnected || performance.now() < until);
    dismiss();
    current = button;
    if (warm) show(button, parent);
    else timer = root.setTimeout(() => show(button, parent), 460);
  }
  function control(e: Event) {
    return e.target instanceof Element ? e.target.closest<HTMLElement>("[data-hint]") : null;
  }
  doc.addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType !== "mouse" || e.buttons) return;
      if (e.target instanceof Node && tip.contains(e.target)) {
        root.clearTimeout(idle);
        return;
      }
      const button = control(e);
      if (button) enter(button);
    },
    capture,
  );
  doc.addEventListener(
    "pointerout",
    (e) => {
      if (!current || e.pointerType !== "mouse") return;
      const next = e.relatedTarget;
      if (next instanceof Node && (current.contains(next) || tip.contains(next))) return;
      if (current === control(e) || (e.target instanceof Node && tip.contains(e.target))) leave();
    },
    capture,
  );
  doc.addEventListener(
    "focusin",
    (e) => {
      const button = control(e);
      if (button?.matches(":focus-visible")) enter(button);
    },
    capture,
  );
  doc.addEventListener(
    "focusout",
    (e) => {
      if (current && control(e) === current) reset();
    },
    capture,
  );
  doc.addEventListener("pointerdown", reset, capture);
  doc.addEventListener("keydown", reset, capture);
  doc.addEventListener(
    "scroll",
    () => {
      if (current) reset();
    },
    capture,
  );
  root.addEventListener("blur", reset, capture);
  root.addEventListener("resize", reset, capture);
  return () => {
    events.abort();
    reset();
  };
}
