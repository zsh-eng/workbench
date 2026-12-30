import { afterEach, expect, test } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { Activity } from "react";
import { SessionThread } from "../../src/web/components/session/SessionThread";
import { useAgentInbox, withSentMessages, type SentMessage } from "../../src/web/data/agent-inbox";
import { type Streaming } from "../../src/web/components/session/streamed-replies";
import "../../src/web/pierre-theme";
import { initializeTheme } from "../../src/web/themes";
import {
  afterFrames,
  cleanUp,
  firstInView,
  frame,
  follows,
  gapOf,
  holds,
  longThread,
  mount,
  nextFrame,
  root,
  scrollerOf,
  Streamed,
  streamReply,
  threadScroller,
  topOf,
  turnEvents,
  units,
  word,
} from "./session-fixture";

afterEach(cleanUp);

test("a slow send acknowledgment cannot roll a delivered reply back to pending", async () => {
  const box = frame();
  const message = {
    id: "a",
    sessionId: "example",
    agent: "claude",
    text: "Check the crossing.",
    noteIds: [],
    attachmentCount: 0,
    createdAt: new Date().toISOString(),
  };
  const pending = { ...message, delivery: "pending" };
  const delivered = { ...message, delivery: "delivered" };
  let publish!: (messages: unknown[]) => void;
  const events = new ReadableStream<Uint8Array>({
    start(controller) {
      publish = (messages) =>
        controller.enqueue(
          new TextEncoder().encode(
            `event: state\ndata: ${JSON.stringify({ messages, drafts: [] })}\n\n`,
          ),
        );
      publish([]);
    },
  });
  let acknowledge!: () => void;
  const fetcher: typeof fetch = async (input) => {
    if (String(input).endsWith("/events")) return new Response(events);
    if (!String(input).endsWith("/messages")) throw new Error("Unexpected inbox request");
    return new Promise<Response>((resolve) => {
      acknowledge = () =>
        resolve(Response.json({ message: pending, state: { messages: [pending], drafts: [] } }));
    });
  };
  let posted: Promise<unknown> | undefined;
  function Inbox() {
    const { state, send } = useAgentInbox("thread", fetcher);
    return (
      <button
        type="button"
        disabled={!state}
        onClick={() => {
          posted = send({ text: message.text, noteIds: [] });
        }}
      >
        {state?.messages[0]?.delivery ?? "Send"}
      </button>
    );
  }
  box.render(<Inbox />);
  await page.getByRole("button", { name: "Send" }).click();
  publish([delivered]);
  await expect.element(page.getByRole("button", { name: "delivered" })).toBeVisible();
  acknowledge();
  await posted;
  await afterFrames(2);
  await expect.element(page.getByRole("button", { name: "delivered" })).toBeVisible();
});

test("while a reply streams in, scroll stays at the reader's position without pinning at the bottom", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(40);
  // As in SessionPanel: the messages that the reader sent, then the reply
  // that streams now, until the transcript has it.
  let sent: SentMessage | undefined;
  let text = "";
  const render = () => {
    const snapshot = store.getSnapshot();
    const items = sent ? withSentMessages(snapshot.items, [sent]) : snapshot.items;
    root!.render(
      <SessionThread
        snapshot={{
          ...snapshot,
          running: true,
          items: text ? [...items, { kind: "agent", id: "streaming-1", at: 50_000, text }] : items,
        }}
      />,
    );
  };
  render();
  await expect.poll(() => units().at(-1)?.dataset.unit).toBe("r39");
  const scroller = threadScroller();
  // Measure streaming after the initial font swap and thread layout settle.
  await document.fonts.ready;
  await follows(scroller);
  const reply = streamReply((count) => {
    text += word(count);
    render();
  });
  const latest = page.getByRole("button", { name: "Latest" });
  const held = async () => {
    await holds(scroller, reply);
    await expect.element(latest).toBeVisible();
  };
  try {
    // Even without scrolling away, streaming words grow below without pinning scrollTop.
    await held();

    // Clicking Latest jumps to the end once, then holds position as more words stream.
    await userEvent.click(latest);
    await expect.poll(() => gapOf(scroller)).toBeLessThan(48);
    await held();

    // Scrolling all the way to the bottom via End or wheel also does not re-pin.
    scroller.focus({ preventScroll: true });
    await userEvent.keyboard("{End}");
    await held();
    await userEvent.wheel(scroller, { delta: { y: -600 } });
    await held();
    await userEvent.wheel(scroller, { delta: { y: 100_000 } });
    await held();

    // A message that the reader sends brings the view to the end once, then stays put.
    await userEvent.wheel(scroller, { delta: { y: -600 } });
    await held();
    sent = {
      id: "m1",
      sessionId: "s1",
      agent: "claude",
      text: "Also check the import.",
      noteIds: [],
      attachmentCount: 0,
      createdAt: new Date(60_000).toISOString(),
      delivery: "sending",
    };
    render();
    await expect.element(page.getByText("Also check the import.")).toBeVisible();
    await held();
  } finally {
    await reply.stop();
  }
});

test("a streaming reply shows whole blocks, and all of its text once it ends", async () => {
  const store = longThread(3);
  const show = (streaming: Streaming) =>
    root!.render(<Streamed store={store} streaming={streaming} />);
  show({ id: "m1", text: "I traced the slow search.\n\n```ts\nconst eligible = catalog.fil" });
  const thread = page.getByRole("log");
  await expect.element(thread.getByText("I traced the slow search.")).toBeVisible();
  // The code block waits for its closing fence, so no line shows cut.
  expect(thread.getByText(/catalog\.fil/).elements()).toHaveLength(0);
  show({
    id: "m1",
    text: "I traced the slow search.\n\n```ts\nconst eligible = catalog.filter(matches);\n```\n\nThe filters ru",
  });
  await expect.element(thread.getByText("const eligible = catalog.filter(matches);")).toBeVisible();
  expect(thread.getByText(/The filters ru/).elements()).toHaveLength(0);
  // The text ended, as when a tool call comes next: the last paragraph shows.
  show({
    id: "m1",
    text: "I traced the slow search.\n\n```ts\nconst eligible = catalog.filter(matches);\n```\n\nThe filters run first.",
    ended: true,
  });
  await expect.element(thread.getByText("The filters run first.")).toBeVisible();
});

test("new streamed blocks land below without moving or gliding the reader's view", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(40);
  const paragraph = (index: number) =>
    `Paragraph ${index}. ${"The filters run before ranking. ".repeat(3)}`;
  let count = 6;
  const text = () =>
    `${Array.from({ length: count }, (_, index) => paragraph(index)).join("\n\n")}\n\n`;
  const show = () =>
    root!.render(<Streamed store={store} streaming={{ id: "m1", text: text() }} />);
  show();
  await expect.element(page.getByText(/^Paragraph 5\./)).toBeInTheDocument();
  const scroller = threadScroller();
  const log = page.getByRole("log", { name: "Session" }).element() as HTMLElement;
  await expect.poll(() => gapOf(scroller)).toBeLessThan(32);
  await afterFrames(30);
  const glides = () => log.getAnimations().filter((animation) => animation.playState === "running");

  // Even when scrolled to the bottom, new blocks land below and nothing in view moves.
  const shown = firstInView();
  for (let round = 0; round < 5; round++) {
    count++;
    show();
    for (let frame = 0; frame < 12; frame++) {
      await nextFrame();
      expect(glides()).toHaveLength(0);
      expect(Math.abs(topOf(shown.key) - shown.top)).toBeLessThan(0.5);
    }
  }
  await expect.element(page.getByText(/^Paragraph 10\./)).toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Latest" })).toBeVisible();
});

test("a change above the view moves nothing when scrolled at the bottom", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(40);
  const paragraph = (index: number) =>
    `Paragraph ${index}. ${"The filters run before ranking. ".repeat(3)}`;
  let count = 6;
  const text = () =>
    `${Array.from({ length: count }, (_, index) => paragraph(index)).join("\n\n")}\n\n`;
  const show = (running = true) =>
    root!.render(
      <Streamed
        store={store}
        streaming={{ id: "m1", text: text(), ended: !running }}
        running={running}
      />,
    );
  show();
  await expect.element(page.getByText(/^Paragraph 5\./)).toBeInTheDocument();
  const scroller = threadScroller();
  const log = page.getByRole("log", { name: "Session" }).element() as HTMLElement;
  await expect.poll(() => gapOf(scroller)).toBeLessThan(32);
  await afterFrames(30);
  const glides = () => log.getAnimations().filter((animation) => animation.playState === "running");

  // A unit above the view grows. The view keeps its place, so nothing on screen
  // moves, and nothing glides.
  const above = units()[0]!;
  expect(above.getBoundingClientRect().bottom).toBeLessThan(scroller.getBoundingClientRect().top);
  const last = units().at(-1)!;
  const top = last.getBoundingClientRect().top;
  above.style.paddingBottom = "120px";
  for (let frame = 0; frame < 8; frame++) {
    await nextFrame();
    expect(glides()).toHaveLength(0);
    expect(Math.abs(last.getBoundingClientRect().top - top)).toBeLessThan(0.5);
  }
  expect(gapOf(scroller)).toBeLessThan(32);

  // When a new block arrives and the turn ends, the anchored unit at the top of the view stays still.
  const shown = firstInView();
  count++;
  show();
  await expect.element(page.getByText(/^Paragraph 6\./)).toBeInTheDocument();
  show(false);
  await afterFrames(4);
  expect(glides()).toHaveLength(0);
  expect(Math.abs(topOf(shown.key) - shown.top)).toBeLessThan(0.5);
});

test("a thread that shows again is still at its end, as after a new width or the message box; only work that comes in view moves", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  // A thread a little taller than its frame, so its end is less than the
  // overscan below its top: a glide could take the move.
  const store = longThread(6);
  let box = 40;
  const show = (mode: "visible" | "hidden") =>
    root!.render(
      <Activity mode={mode}>
        <SessionThread snapshot={store.getSnapshot()} footer={<div style={{ height: box }} />} />
      </Activity>,
    );
  show("visible");
  await expect.element(page.getByText(/^Reply 5\./)).toBeInTheDocument();
  const scroller = threadScroller();
  const log = document.querySelector<HTMLElement>('[aria-label="Session"]')!;
  await expect.poll(() => gapOf(scroller)).toBeLessThan(32);
  await afterFrames(30);
  const range = scroller.scrollHeight - scroller.clientHeight;
  expect(range).toBeGreaterThan(40);
  expect(range).toBeLessThan(1200);
  const glides = () => log.getAnimations().filter((animation) => animation.playState === "running");
  const rises = () => units().filter((unit) => unit.getAnimations().length > 0);
  const last = () => units().at(-1)!.getBoundingClientRect().top;

  // Hidden, as a thread in another workspace, then shown again: it is at its
  // end from the first frame, and nothing glides.
  for (let round = 0; round < 2; round++) {
    show("hidden");
    await afterFrames(3);
    show("visible");
    await nextFrame();
    const top = last();
    expect(gapOf(scroller)).toBeLessThan(32);
    for (let frame = 0; frame < 12; frame++) {
      await nextFrame();
      expect(glides()).toHaveLength(0);
      expect(Math.abs(last() - top)).toBeLessThan(0.5);
    }
  }

  // The message box grows: the end moves up with it at once, without a glide.
  box = 100;
  show("visible");
  for (let frame = 0; frame < 12; frame++) {
    await nextFrame();
    expect(glides()).toHaveLength(0);
  }
  expect(gapOf(scroller)).toBeLessThan(32);

  // A new width, as when a pane opens beside the thread, rewraps it: the end
  // stays in place at once, without a glide.
  mount!.style.width = "380px";
  for (let frame = 0; frame < 12; frame++) {
    await nextFrame();
    expect(glides()).toHaveLength(0);
    expect(gapOf(scroller)).toBeLessThan(32);
  }

  // Work that lands while the thread is hidden stays below the reader's saved position.
  const beforeHidden = scroller.scrollTop;
  show("hidden");
  store.applyAll(turnEvents(7, 1));
  show("hidden");
  await afterFrames(3);
  show("visible");
  await nextFrame();
  await expect.element(page.getByText(/^Reply 7\./)).toBeInTheDocument();
  expect(Math.abs(scroller.scrollTop - beforeHidden)).toBeLessThan(2);
  for (let frame = 0; frame < 12; frame++) {
    await nextFrame();
    expect(glides()).toHaveLength(0);
    expect(rises()).toHaveLength(0);
  }
});

test("a reply that stops streaming stays until the transcript has it, so the reader's place holds", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(40);
  const text = Array.from(
    { length: 24 },
    (_, index) => `Paragraph ${index}. ${"The filters run before ranking. ".repeat(4)}`,
  ).join("\n\n");
  const show = (streaming?: Streaming) =>
    root!.render(<Streamed store={store} streaming={streaming} />);
  show({ id: "m1", text: `${text}\n\nThe last one is still arr` });
  await expect.element(page.getByText(/^Paragraph 23\./)).toBeInTheDocument();
  const scroller = threadScroller();
  await expect.poll(() => gapOf(scroller)).toBeLessThan(32);
  // The reader moves up a little, less than the reply's height.
  for (let step = 0; step < 3; step++) await userEvent.wheel(scroller, { delta: { y: -80 } });
  await expect.element(page.getByRole("button", { name: "Latest" })).toBeVisible();
  await afterFrames(10);
  const top = scroller.scrollTop;
  const height = scroller.scrollHeight;

  // The turn ends before the transcript has the reply: it stays, with its
  // last paragraph.
  show(undefined);
  await afterFrames(10);
  expect(page.getByText(/^Paragraph 0\./).elements()).toHaveLength(1);
  await expect.element(page.getByText("The last one is still arr")).toBeInTheDocument();
  expect(scroller.scrollHeight).toBeGreaterThanOrEqual(height);
  expect(Math.abs(scroller.scrollTop - top)).toBeLessThan(1);

  // The transcript's copy takes its place, once.
  store.applyAll([
    {
      at: 90_000,
      update: {
        sessionUpdate: "agent_message_chunk" as const,
        messageId: "m1",
        content: { type: "text" as const, text: `${text}\n\nThe last one is still arr` },
      },
    },
  ]);
  await afterFrames(10);
  expect(page.getByText(/^Paragraph 0\./).elements()).toHaveLength(1);
  expect(Math.abs(scroller.scrollTop - top)).toBeLessThan(1);
  await expect.element(page.getByRole("button", { name: "Latest" })).toBeVisible();
});

test("a subagent's view starts at the end and keeps scroll position without pinning as its reply streams", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(0);
  const chunk = (at: number, text: string) => ({
    at,
    update: {
      sessionUpdate: "agent_message_chunk" as const,
      messageId: "sub",
      content: { type: "text" as const, text },
      _meta: { med: { parentToolCallId: "fetches" } },
    },
  });
  store.applyAll([
    {
      at: 0,
      update: {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "Clear the cache." },
      },
    },
    {
      at: 1000,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "fetches",
        title: "Find every place that fetches",
        kind: "other",
        status: "in_progress",
        _meta: { med: { tool: "Agent" } },
      },
    },
    chunk(1100, "A paragraph of the subagent's reply.\n\n".repeat(40)),
  ] as Parameters<typeof store.applyAll>[0]);
  const render = () =>
    root!.render(<SessionThread snapshot={{ ...store.getSnapshot(), running: true }} />);
  render();
  await userEvent.click(page.getByRole("tab", { name: "Find every place that fetches" }));
  const scroller = scrollerOf(
    page.getByRole("log", { name: "Find every place that fetches" }).element(),
  );
  await expect.poll(() => gapOf(scroller)).toBeLessThan(32);
  const reply = streamReply((count) => {
    store.applyAll([chunk(2000 + count, word(count))]);
    render();
  });
  try {
    // At the bottom, new streamed words do not pin scrollTop.
    await holds(scroller, reply);
    for (let step = 0; step < 3; step++) await userEvent.wheel(scroller, { delta: { y: -8 } });
    await holds(scroller, reply);
    await userEvent.wheel(scroller, { delta: { y: 100_000 } });
    await holds(scroller, reply);
  } finally {
    await reply.stop();
  }
});

test("a repeated short reply still streams and hands off to the transcript without replaying rise", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(0);
  store.applyAll([
    {
      at: 1000,
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "u1",
        content: { type: "text", text: "First task." },
      },
    },
    {
      at: 2000,
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "m1",
        content: { type: "text", text: "Done." },
      },
    },
    {
      at: 3000,
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "u2",
        content: { type: "text", text: "Second task." },
      },
    },
  ]);
  const show = (streaming?: Streaming, running = true) =>
    root!.render(<Streamed store={store} streaming={streaming} running={running} />);
  show(undefined, true);
  await expect.element(page.getByText("Second task.")).toBeVisible();

  // Streaming the same short phrase "Done." in turn 2 must not be suppressed
  // by turn 1's "Done." reply.
  show({ id: "m2", text: "Done.", ended: true }, true);
  await expect.poll(() => document.querySelector('[data-unit="streaming-m2"]')).toBeTruthy();

  // When the transcript's copy arrives with the matching message ID, it takes
  // over without triggering data-rise again.
  store.applyAll([
    {
      at: 4000,
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "m2",
        content: { type: "text", text: "Done." },
      },
    },
  ]);
  show(undefined, false);
  await expect.poll(() => document.querySelector('[data-unit="m2"]')).toBeTruthy();
  expect(document.querySelector('[data-unit="streaming-m2"]')).toBeNull();
  expect(document.querySelector<HTMLElement>('[data-unit="m2"]')?.dataset.rise).toBeUndefined();
});

test("streaming growth inside a tall block at the same width does not drag scrollTop downward", async () => {
  await page.viewport(1280, 900);
  initializeTheme();
  const store = longThread(8);
  const longLine = (n: number) =>
    `Step ${n}: verifying streaming growth without dragging scrollTop downward. `.repeat(2);
  let thoughtText = Array.from({ length: 40 }, (_, i) => longLine(i)).join("\n");
  const show = (running: boolean) => {
    const base = store.getSnapshot();
    const items = [
      ...base.items,
      {
        kind: "user" as const,
        id: "u-live",
        at: 89_000,
        content: [{ type: "text" as const, text: "Run the check." }],
      },
      { kind: "thought" as const, id: "live-thought", at: 90_000, text: thoughtText },
    ];
    root!.render(<SessionThread snapshot={{ ...base, items, running }} />);
  };
  // Start with a live thought block at the tail, open it so its `<p>` crosses the top edge.
  show(true);
  const toggle = page.getByRole("button", { name: /Thinking|Thought/ }).last();
  await expect.element(toggle).toBeVisible();
  const scroller = threadScroller();
  await expect.poll(() => gapOf(scroller)).toBeLessThan(32);
  await afterFrames(15);

  await toggle.click();
  await afterFrames(10);
  // Position inside the middle of the tall thought block so it crosses the top edge.
  scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true }));
  scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight - 250);
  await afterFrames(10);
  const pinnedTop = scroller.scrollTop;

  // Turn starts running and appends many lines to the same connected thought `<p>`.
  for (let round = 1; round <= 4; round++) {
    thoughtText +=
      "\n" + Array.from({ length: 15 }, (_, i) => longLine(40 + round * 15 + i)).join("\n");
    show(true);
    await afterFrames(8);
  }
  // Width did not change, so scrollTop must stay fixed (not dragged down by partMove).
  expect(Math.abs(scroller.scrollTop - pinnedTop)).toBeLessThan(2);
});
