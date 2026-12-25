import { flushSync } from "react-dom";
import { afterEach, expect, test } from "vite-plus/test";
import type { ReadingPositions } from "@/v2/behaviors/scroll-anchor";
import type { SessionTurn } from "@/v2/behaviors/stream-store";
import { SessionThreadView } from "@/v2/primitives/SessionThreadView";
import { ThemeScope } from "@/v2/theme/ThemeScope";
import { cleanUp, frame, mount } from "./session-fixture";

afterEach(cleanUp);

function turn(i: number, extra = ""): SessionTurn {
  return {
    id: "turn-" + i,
    role: i % 2 ? "assistant" : "user",
    createdAt: "",
    blocks: [
      {
        kind: "markdown",
        id: "text-" + i,
        text: "Station " + i + ". " + "A longer line of text. ".repeat(Math.abs(i % 7)) + extra,
      },
    ],
  };
}

const box = () => mount!.querySelector<HTMLElement>('[data-slot="thread-scroll-viewport"]')!;
const pill = () => mount!.querySelector<HTMLButtonElement>('[data-slot="jump-to-latest"]');
const distance = () => box().scrollHeight - box().clientHeight - box().scrollTop;
function visible() {
  const b = box().getBoundingClientRect();
  for (const node of box().querySelectorAll<HTMLElement>("[data-turn-measure-id]")) {
    const r = node.getBoundingClientRect();
    if (r.bottom > b.top && r.top < b.bottom)
      return { id: node.dataset.turnMeasureId, offset: r.top - b.top };
  }
  throw Error("No visible turn");
}
async function settle() {
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
}
function fixture() {
  const root = frame({ width: "435px" });
  const positions: ReadingPositions = new Map();
  let seq = 0;
  return (id: string, turns: SessionTurn[], loading = false, generation = 1) => {
    flushSync(() =>
      root.render(
        <ThemeScope theme="dark">
          <SessionThreadView
            key={id}
            positions={positions}
            generation={generation}
            loading={loading}
            triggerOptions={[]}
            height={370}
            store={{ threadId: id, status: "idle", seq: ++seq, turns }}
          />
        </ThemeScope>,
      ),
    );
  };
}

for (const size of [18, 24, 26, 200]) {
  test("replay hydration, append, page, switch and jump with " + size + " turns", async () => {
    const draw = fixture();
    const turns = Array.from({ length: size }, (_, i) => turn(i));
    draw("a", [], true);
    draw("a", turns);
    await settle();
    expect(distance()).toBeLessThanOrEqual(1);
    expect(pill()).toBeNull();
    box().scrollTop = 139;
    await settle();
    const start = visible();
    expect(pill()?.textContent).toContain("Jump to latest");
    draw(
      "a",
      turns.map((t) => ({ ...t, createdAt: "later" })),
    );
    expect(pill()?.textContent).toContain("Jump to latest");
    const page = [...Array.from({ length: 32 }, (_, i) => turn(i - 32)), ...turns];
    draw("a", page);
    await settle();
    expect(visible().id).toBe(start.id);
    expect(Math.abs(visible().offset - start.offset)).toBeLessThanOrEqual(1);
    expect(pill()?.textContent).toContain("Jump to latest");
    const top = box().scrollTop;
    draw("a", [...page.slice(0, -1), turn(size - 1, " Appended.")]);
    await settle();
    expect(box().scrollTop).toBe(top);
    expect(pill()?.textContent).toContain("New output below");
    draw("b", turns);
    await settle();
    expect(distance()).toBeLessThanOrEqual(1);
    draw("a", [], true);
    draw("a", [turn(801)], true);
    await settle();
    draw("a", page);
    await settle();
    expect(visible().id).toBe(start.id);
    expect(Math.abs(visible().offset - start.offset)).toBeLessThanOrEqual(1);
    expect(pill()?.textContent).toContain("Jump to latest");
    pill()!.click();
    await settle();
    expect(distance()).toBeLessThanOrEqual(1);
    expect(pill()).toBeNull();
  });
}

test("seeded reader schedules keep an independent first row and offset across remounts", async () => {
  let seed = 0x330;
  const next = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  };
  const draw = fixture();
  for (let n = 0; n < 36; n++) {
    const trace = "schedule " + n + " seed " + seed;
    const count = 14 + next(150);
    const turns = Array.from({ length: count }, (_, i) => turn(i));
    const key = trace;
    if (next(2)) draw(key, [], true);
    draw(key, turns);
    await settle();
    expect(distance()).toBeLessThanOrEqual(1);
    box().scrollTop = next(Math.floor((box().scrollHeight - box().clientHeight) * 0.8));
    await settle();
    const saved = visible();
    draw("other", turns.slice(0, 5));
    const more = [...turns, turn(count), turn(count + 1)];
    if (next(3)) draw(key, [], true);
    draw(key, more, false, 2);
    await settle();
    expect(visible().id).toBe(saved.id);
    expect(Math.abs(visible().offset - saved.offset)).toBeLessThanOrEqual(1);
    expect(pill()?.textContent).toContain("Jump to latest");
    if (distance() <= box().clientHeight) continue;
    pill()!.click();
    await settle();
    expect(distance()).toBeLessThanOrEqual(1);
  }
});

test("a tall code block and a late image settle at the end until the reader moves", async () => {
  const draw = fixture();
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 24;
  const code = Array.from({ length: 36 }, (_, i) => "const station" + i + " = " + i + ";").join(
    "\n",
  );
  const turns = Array.from({ length: 80 }, (_, i) => turn(i));
  turns[79] = turn(
    79,
    "\n\n```ts\n" + code + "\n```\n\n![Chart](" + canvas.toDataURL() + ")\n\nLast paragraph.",
  );
  draw("chart", turns);
  await settle();
  box().scrollTop = 0;
  await settle();
  pill()!.click();
  await settle();
  const img = box().querySelector<HTMLImageElement>('img[alt="Chart"]')!;
  expect(img).toBeTruthy();
  const grow = async (height: number) => {
    canvas.height = height;
    img.src = canvas.toDataURL();
    await img.decode();
    await settle();
  };
  const before = box().scrollHeight;
  await grow(186);
  expect(box().scrollHeight).toBeGreaterThan(before + 100);
  expect(distance()).toBeLessThanOrEqual(1);
  box().scrollTop -= 130;
  await settle();
  const saved = box().scrollTop;
  await grow(300);
  expect(box().scrollTop).toBe(saved);
  expect(pill()?.textContent).toContain("Jump to latest");
});

test("zero scroll, a full reset and a short jump keep the action honest", async () => {
  const draw = fixture();
  const turns = Array.from({ length: 16 }, (_, i) => turn(i));
  draw("a", turns);
  await settle();
  box().scrollTop = 0;
  await settle();
  draw("b", turns);
  draw("a", turns);
  await settle();
  expect(box().scrollTop).toBe(0);
  expect(pill()?.textContent).toContain("Jump to latest");
  draw("a", [...turns, turn(16), turn(17)], false, 2);
  expect(pill()?.textContent).toContain("Jump to latest");
  box().scrollTop = box().scrollHeight - box().clientHeight - 180;
  await settle();
  pill()!.click();
  await expect.poll(distance).toBeLessThanOrEqual(1);
  expect(pill()).toBeNull();
});

test("earlier work can change the first assistant ID without losing the visible reply", async () => {
  const draw = fixture();
  const turns = Array.from({ length: 52 }, (_, i) => turn(i + 1));
  draw("a", turns);
  await settle();
  box().scrollTop = 25;
  await settle();
  const before = visible();
  expect(before.id).toBe("turn-1");
  const merged = { ...turns[0]!, id: "earlier-tool" };
  draw("a", [...Array.from({ length: 50 }, (_, i) => turn(i - 50)), merged, ...turns.slice(1)]);
  await settle();
  expect(visible().id).toBe("earlier-tool");
  expect(Math.abs(visible().offset - before.offset)).toBeLessThanOrEqual(1);
});
