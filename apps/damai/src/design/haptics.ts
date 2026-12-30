let last = -Infinity;

// A detent is a discrete change, never a continuous vibration while moving.
export function haptic(kind: "prepare" | "tick" | "snap" | "success") {
  const native = window.damaiNative;
  if (!native?.haptic || document.hidden) return;
  const now = performance.now();
  if (kind === "tick" && now - last < 48) return;
  if (kind !== "prepare") last = now;
  void native.haptic(kind).catch(() => {
    /* Feedback is optional on older shells. */
  });
}
