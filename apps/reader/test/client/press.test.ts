import { afterEach, expect, it, vi } from "vite-plus/test";
import { installPressFeedback } from "@/components/ui/press";
import { PRESS } from "@/lib/motion";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

// A deterministic animation clock. Finish callbacks can arrive after a
// cancellation or a newer press, independently of pointer and key events.
function scene() {
  const live = new Map<Animation, Element>();
  const history: Animation[] = [];
  const button = document.createElement("button");
  button.dataset.press = "icon";
  const face = document.createElement("span");
  face.dataset.pressFace = "";
  button.append(face);
  document.body.append(button);
  let inside = true;
  vi.spyOn(document, "elementFromPoint").mockImplementation(() => (inside ? face : document.body));
  const animate = vi.fn(function (
    this: Element,
    _frames: Keyframe[],
    _timing: KeyframeAnimationOptions,
  ) {
    const animation = {
      playState: "running",
      cancel() {
        live.delete(animation);
      },
    } as Animation;
    live.set(animation, this);
    history.push(animation);
    return animation;
  });
  Object.assign(button, { animate });
  Object.assign(face, { animate });
  const dispose = installPressFeedback();
  const pointer = (type: string, id = 1) =>
    button.dispatchEvent(new PointerEvent(type, { pointerId: id, isPrimary: true, bubbles: true }));
  const key = (type: string, k = " ") =>
    button.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true }));
  function finish(a: Animation) {
    Object.defineProperty(a, "playState", { value: "finished", configurable: true });
    if (a.onfinish) {
      live.delete(a);
      a.onfinish.call(a, {} as AnimationPlaybackEvent);
    }
  }
  return {
    live,
    history,
    button,
    face,
    animate,
    pointer,
    key,
    dispose,
    finish,
    leave() {
      inside = false;
      pointer("pointermove");
      inside = true;
    },
  };
}

it("commits without waiting for the dip, ignores a stale completion and holds until release", () => {
  const s = scene();
  try {
    let clicks = 0;
    s.button.onclick = () => clicks++;
    s.pointer("pointerdown");
    s.pointer("pointerup");
    s.button.click();
    expect(clicks).toBe(1);
    expect(s.animate).toHaveBeenCalledTimes(1);
    expect(s.animate.mock.calls[0][1]).toMatchObject(PRESS.icon.down);
    s.pointer("pointerdown");
    s.finish(s.history[0]);
    s.finish(s.history[1]);
    expect([...s.live.values()]).toEqual([s.face]);
    s.pointer("pointerup", 2);
    expect(s.animate).toHaveBeenCalledTimes(2);
    s.pointer("pointerup");
    expect(s.animate.mock.calls[2][1]).toMatchObject(PRESS.icon.release);
    s.finish(s.history[2]);
    expect(s.live.size).toBe(0);
  } finally {
    s.dispose();
  }
});

it("fuzzes interrupted holds and stale animation completions against a seeded input model", () => {
  for (let seed = 1; seed <= 64; seed++) {
    const s = scene();
    try {
      let state = seed;
      let held: "pointer" | "key" | null = null;
      let latest: Animation | undefined;
      const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
      for (let step = 0; step < 128; step++) {
        const op = random() % 13;
        const wasHeld = held;
        switch (op) {
          case 0:
          case 1:
            s.pointer("pointerdown");
            held = "pointer";
            latest = s.history.at(-1);
            break;
          case 2:
            s.key("keydown");
            held = "key";
            latest = s.history.at(-1);
            break;
          case 3:
            s.pointer("pointerup");
            if (held === "pointer") held = null;
            break;
          case 4:
            s.key("keyup");
            if (held === "key") held = null;
            break;
          case 5:
            s.leave();
            if (held === "pointer") held = null;
            break;
          case 6:
            s.pointer("pointercancel");
            if (held === "pointer") held = null;
            break;
          case 7:
            window.dispatchEvent(new Event("blur"));
            held = null;
            break;
          case 8:
            window.dispatchEvent(new Event("scroll"));
            held = null;
            break;
          case 9:
            if (s.history.length) s.finish(s.history[random() % s.history.length]);
            break;
          case 10:
            for (const a of [...s.live.keys()]) s.finish(a);
            break;
          case 11:
            s.pointer("pointerup", 7);
            break;
          case 12:
            s.button.disabled = true;
            s.pointer("pointerdown");
            s.button.disabled = false;
            held = null;
            break;
        }
        if (wasHeld && !held && op >= 5 && latest && s.live.has(latest))
          throw new Error(`seed ${seed} step ${step} event ${op} failed to cancel`);
        if (s.live.size > 1 || (held && (!latest || s.live.get(latest) !== s.face)))
          throw new Error(
            `seed ${seed} step ${step} event ${op} expected ${held}, live ${s.live.size}`,
          );
      }
      s.dispose();
      for (let i = 0; i < 2; i++) for (const a of [...s.live.keys()]) s.finish(a);
      expect(s.live.size).toBe(0);
    } finally {
      s.dispose();
      s.button.remove();
      vi.restoreAllMocks();
    }
  }
});
