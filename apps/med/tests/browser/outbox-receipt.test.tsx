import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import type { AgentMessage } from "../../src/shared/agent-inbox";
import { useOutbox, type Deliver } from "../../src/web/data/outbox";

test("an unrelated event during retry leaves the reply visible until the inbox has it", async () => {
  const root = createRoot(document.createElement("div"));
  const key = crypto.randomUUID();
  const id = crypto.randomUUID();
  let acknowledge!: (message: AgentMessage) => void;
  const receipt = new Promise<AgentMessage>((resolve) => {
    acknowledge = resolve;
  });
  const send = vi.fn<Deliver>().mockRejectedValueOnce(new Error("Busy")).mockReturnValue(receipt);
  const storage = "med:outbox:" + key;
  let box: ReturnType<typeof useOutbox>;
  function Panel({ ids }: { ids: string[] }) {
    box = useOutbox(key, send, new Set(ids));
    return null;
  }
  const render = (ids: string[]) => flushSync(() => root.render(<Panel ids={ids} />));
  const row = () => box.outgoing.find((entry) => entry.id === id);
  const createdAt = new Date().toISOString();
  const input = { text: "Use minutes.", noteIds: [] };
  try {
    render([]);
    flushSync(() => box.send({ input, id, createdAt, comments: [] }));
    await expect.poll(() => row()?.error).toEqual("Busy");
    flushSync(() => box.retry(id));
    render(["another-message"]);
    acknowledge({
      ...input,
      id,
      sessionId: "s1",
      agent: "claude",
      attachmentCount: 0,
      createdAt,
      delivery: "delivered",
    });
    await expect.poll(() => localStorage.getItem(storage)).toBeNull();
    render(["another-message"]);
    expect(row()?.input.text).toBe("Use minutes.");
    expect(row()?.error).toBeUndefined();
    expect(row()?.receipt?.delivery).toBe("delivered");
    render(["another-message", id]);
    await expect.poll(row).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    root.unmount();
    localStorage.removeItem(storage);
  }
});
