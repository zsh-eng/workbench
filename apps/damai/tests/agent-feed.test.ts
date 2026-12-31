import { afterEach, expect, it, vi } from "vite-plus/test";
import { AgentFeed, type Poll } from "../src/vault/agent-feed";
import { AgentDisplays } from "../src/editor/agents";
import { publish } from "../src/editor/agent-layer";
import type { PresenceView } from "../src/vault/presence";
import type { Buffer } from "../src/editor/documents";
import type { SelectionJob, SelectionReply } from "../src/editor/agent-positions";
import type { EditorView } from "@codemirror/view";
import { ChangeSet } from "@codemirror/state";

vi.mock("../src/editor/agent-layer", () => ({ publish: vi.fn(), retainAgents: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const file = crypto.randomUUID(),
  session = crypto.randomUUID();
function peer(at: number): PresenceView {
  const point = { cursor: btoa(String(at)), after: true };
  return {
    file,
    seq: 3,
    session,
    label: "Rowan",
    kind: "cursor",
    expiresAt: 1500,
    selection: { frontiers: [], anchor: point, head: point },
  };
}
const snapshot = (at: number) => ({ agents: [peer(at)], version: crypto.randomUUID(), now: 1000 });

it("expires a silent peer, rejects malformed positions and ignores a stopped long poll", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const feed = new AgentFeed(),
    seen = vi.fn(),
    wake = vi.fn();
  feed.subscribe(seen);
  const pending = Promise.withResolvers<unknown>();
  const first = snapshot(2);
  const poll = vi.fn<Poll>((v) => (v ? pending.promise : Promise.resolve(first)));
  feed.open(poll, wake);
  feed.open(poll, wake);
  await vi.advanceTimersByTimeAsync(19);
  expect(poll).toHaveBeenCalledTimes(2);
  expect(poll.mock.calls[1]![0]).toBe(first.version);
  expect(wake).toHaveBeenCalledExactlyOnceWith(3);
  expect(seen).toHaveBeenLastCalledWith([expect.objectContaining({ session })]);
  await vi.advanceTimersByTimeAsync(482);
  expect(seen).toHaveBeenLastCalledWith([]);
  feed.stop();
  expect(poll.mock.calls[1]![1].aborted).toBe(true);
  const second = snapshot(5);
  second.agents[0]!.label = "New";
  feed.open(async (v) => (v ? new Promise(() => {}) : second), wake);
  pending.resolve(snapshot(6));
  await vi.advanceTimersByTimeAsync(20);
  expect(seen).toHaveBeenLastCalledWith([expect.objectContaining({ label: "New" })]);
  expect(wake).toHaveBeenCalledTimes(2);
  feed.stop();
  const malformed = snapshot(9);
  malformed.agents[0]!.selection.head.cursor = "??";
  feed.open(async () => malformed, wake);
  await vi.advanceTimersByTimeAsync(20);
  expect(seen).toHaveBeenLastCalledWith([]);
  expect(wake).toHaveBeenCalledTimes(2);
  feed.stop();
});
class Resolver {
  static live: Resolver;
  sent: SelectionJob[] = [];
  terminate = vi.fn();
  onmessage?: (e: { data: SelectionReply }) => void;
  constructor() {
    Resolver.live = this;
  }
  postMessage(job: SelectionJob | { release: number }) {
    if ("agents" in job) this.sent.push(job);
  }
  reply(i: number, pos: number) {
    const { request } = this.sent[i]!;
    this.onmessage!({
      data: {
        request,
        cached: true,
        marks: [
          {
            session,
            seq: 3,
            kind: "cursor",
            report: request,
            anchor: pos,
            head: pos,
            label: "Rowan",
          },
        ],
      },
    });
  }
}
it("coalesces repeated moves across views, maps uncommitted input, and drops the last worker", () => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", Resolver);
  const feed = new AgentFeed();
  let send!: (reports: PresenceView[]) => void;
  vi.spyOn(feed, "subscribe").mockImplementation((fn) => {
    send = fn;
    return () => {};
  });
  const layer = new AgentDisplays(feed);
  const note = {
    basis: { id: file, text: "Many lines" },
    pending: ChangeSet.of({ from: 0, insert: "a " }, 10).desc,
    observeBase: () => () => {},
  } as unknown as Buffer;
  const a = {} as EditorView,
    b = {} as EditorView;
  const closeA = layer.attach(note, a);
  send([peer(1)]);
  const closeB = layer.attach(note, b);
  const worker = Resolver.live;
  for (let i = 2; i <= 8; i++) send([peer(i)]);
  expect(worker.sent).toHaveLength(1);
  worker.reply(0, 1);
  expect(publish).not.toHaveBeenCalled();
  expect(worker.sent).toHaveLength(2);
  expect(worker.sent[1]!.base).toBeUndefined();
  expect(worker.sent[1]!.agents).toEqual([peer(8)]);
  worker.reply(1, 8);
  for (const view of [a, b])
    expect(publish).toHaveBeenCalledWith(view, [expect.objectContaining({ anchor: 10, head: 10 })]);
  send([peer(8)]);
  expect(worker.sent).toHaveLength(2);
  send([peer(3)]);
  closeA();
  closeB();
  send([]);
  worker.reply(2, 3);
  expect(publish).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(10001);
  expect(worker.terminate).toHaveBeenCalledOnce();
  layer.close();
});
