export type CoverMode = "quiet" | "hinge";
export interface Point {
  x: number;
  y: number;
}

export function coverPointer({ left, top, width, height }: DOMRect, point: Point): Point {
  const axis = (distance: number, length: number) =>
    Math.max(-1, Math.min(1, (2 * distance) / Math.max(1, length) - 1));
  return { x: axis(point.x - left, width), y: axis(point.y - top, height) };
}

export function insideCover(rect: DOMRect, point: Point, margin: number) {
  return (
    point.x >= rect.left - margin &&
    point.x <= rect.right + margin &&
    point.y >= rect.top - margin &&
    point.y <= rect.bottom + margin
  );
}

// Lift on first contact. Only the hinge waits for a longer look.
export function createCoverMotion() {
  return { x: 0, y: 0, lift: 0, open: 0, dwell: 0 };
}

type CoverMotion = ReturnType<typeof createCoverMotion>;

export function stepCover(
  state: CoverMotion,
  target: Point | null,
  mode: CoverMode,
  elapsed: number,
) {
  const dt = Math.max(0, Math.min(48, elapsed));
  const ease = (tau: number) => 1 - Math.exp(-dt / tau);
  state.dwell = target ? Math.min(100, state.dwell + dt) : 0;
  const lift = target ? 1 : 0;
  const open = lift && state.dwell > 96 ? 1 : 0;
  const follow = ease(target ? (mode === "hinge" ? 106 : 96) : 116);
  state.x += ((target?.x ?? 0) - state.x) * follow;
  state.y += ((target?.y ?? 0) - state.y) * follow;
  state.lift += (lift - state.lift) * ease(lift ? 145 : 115);
  state.open += (open - state.open) * ease(open ? 103 : 87);
  if (!target) return state.lift > 0.002 || state.open > 0.002;
  return (
    2 - state.lift - state.open + Math.abs(target.x - state.x) + Math.abs(target.y - state.y) >
    0.002
  );
}

// Inverse of the CSS rotation order. In jacket coordinates the highlight
// peaks where the tangential components of the eye and window cancel.
function softLight(pitch: number, yaw: number, roll: number, hinge: number) {
  const rad = Math.PI / 180;
  const ca = Math.cos(pitch * rad),
    sa = Math.sin(pitch * rad);
  const cb = Math.cos(yaw * rad),
    sb = Math.sin(yaw * rad);
  const cc = Math.cos(roll * rad),
    sc = Math.sin(roll * rad);
  const cd = Math.cos(hinge * rad),
    sd = Math.sin(hinge * rad);
  function local(x: number, y: number, z: number) {
    const y1 = ca * y + sa * z,
      z1 = -sa * y + ca * z;
    const x2 = cb * x - sb * z1,
      z2 = sb * x + cb * z1;
    const x3 = cc * x2 + sc * y1;
    return { x: cd * x3 + sd * z2, y: cc * y1 - sc * x2, z: -sd * x3 + cd * z2 };
  }
  const light = local(-0.225, -0.681, 0.697);
  const eye = local(0, 0, 1);
  const dx = light.x + eye.x,
    dy = light.y + eye.y;
  return {
    x: 73 * dx,
    y: 49 * dy,
    shine: 0.025 + 0.049 * Math.max(0, light.z) + 0.113 * Math.exp(-1.95 * (dx * dx + dy * dy)),
  };
}

export function coverPose({ x, y, lift, open }: CoverMotion, mode: CoverMode) {
  const preview = mode === "hinge";
  // A larger jacket already travels farther on screen. Keep its angles
  // close to the shelf so the cover stays in front of the page block.
  const strength = preview ? 0.75 : 0.69;
  const gain = 1.48;
  const turn = lift * strength;
  const pitch = (19.5 - 2.65 * y * gain) * turn;
  const yaw = (22 + 3.75 * x * gain) * turn;
  const roll = (-5.7 - (0.8 * x + 0.55 * y) * gain) * turn;
  const hinge = (20 - 0.8 * x) * strength * open;
  const left = -3 * turn + (preview ? x * lift * 1.5 : 0);
  const top = -0.85 * turn + lift * (preview ? 1.1 * y - 0.75 : -0.69);
  const light = softLight(pitch, yaw, roll, hinge);
  return {
    pitch,
    yaw,
    roll,
    hinge,
    left,
    top,
    scale: 1 + 0.012 * turn,
    lightX: light.x,
    lightY: light.y,
    shine: light.shine * lift,
  };
}
