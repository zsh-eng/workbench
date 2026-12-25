import { flushSync } from "react-dom";
import { afterEach, expect, test } from "vite-plus/test";
import { sessionSnapshotToStreamStore } from "@/v2/app/daemon-adapter";
import { useStreamedReplies } from "@/web/components/session/streamed-replies";
import type { SessionItem, SessionSnapshot } from "@/web/data/session-store";
import { cleanUp, frame, mount } from "./session-fixture";

afterEach(cleanUp);

// Both producers can publish first. Check every intermediate frame, including
// the interval after the last delta and before the transcript catches up.
for (const sameId of [true, false]) {
  for (const endsTurn of [true, false]) {
    for (const first of ["save", "stop", "transcript", "together", "mount", "history", "thought"]) {
      test(`stream handoff first=${first}, sameId=${sameId}, endsTurn=${endsTurn}`, () => {
        const root = frame();
        const text = "The lock is released.";
        const live = { id: "live", text };
        const answer: SessionItem = {
          kind: "agent",
          id: sameId ? live.id : "saved",
          text,
          at: 5,
          endsTurn,
        };
        const start: SessionItem[] = [
          { ...answer, id: "old", at: 1, endsTurn: true },
          { kind: "user", id: "question", at: 2, content: [{ type: "text", text: "Again?" }] },
        ];
        const saved: SessionItem[] = [...start, answer];
        if (first === "thought")
          saved.push({ kind: "thought", id: "next", text: "Thinking", at: 6 });
        function Window({ items, streaming }: { items: SessionItem[]; streaming?: typeof live }) {
          const streamingReplies = useStreamedReplies(items, streaming, "partial");
          const { turns } = sessionSnapshotToStreamStore(
            "thread",
            { items, running: !!streaming, plan: [], toolCalls: 0 },
            { streamingReplies },
          );
          return turns
            .flatMap((turn) =>
              turn.blocks.flatMap((block) => (block.kind === "markdown" ? [block.text] : [])),
            )
            .join("|");
        }
        const draw = (items: SessionItem[], streaming?: typeof live) => {
          flushSync(() => root.render(<Window items={items} streaming={streaming} />));
          expect(mount?.textContent).toBe([text, "Again?", text].join("|"));
        };
        if (first === "history") {
          flushSync(() => root.render(<Window items={[]} streaming={live} />));
          draw(start, live);
        } else if (first !== "mount" && first !== "thought")
          flushSync(() => root.render(<Window items={start} />));
        if (first === "transcript") draw(saved);
        if (first === "save" || first === "stop") draw(start, live);
        if (first === "stop") draw(start);
        else draw(saved, live);
        draw(saved);
      });
    }
  }
}

test("one saved message cannot replace two pending replies with a shared prefix", () => {
  const root = frame();
  function Pending({ items, id, text }: { items: SessionItem[]; id: string; text: string }) {
    const replies = useStreamedReplies(items, { id, text }, "partial");
    return replies.map((reply) => reply.text).join("|");
  }
  const saved: SessionItem[] = [{ kind: "agent", id: "saved", text: "Checked A", at: 1 }];
  const draw = (items: SessionItem[], id: string, text: string) =>
    flushSync(() => root.render(<Pending items={items} id={id} text={text} />));
  draw([], "one", "Checked A");
  draw([], "two", "Checked");
  expect(mount?.textContent).toBe("Checked A|Checked");
  draw(saved, "two", "Checked");
  expect(mount?.textContent).toBe("Checked");
  draw(saved, "two", "Checked B");
  expect(mount?.textContent).toBe("Checked B");
});

test("trace successive deltas over 1,000 saved turns", () => {
  const snapshot: SessionSnapshot = { items: [], plan: [], running: true, toolCalls: 0 };
  for (let i = 0; i < 500; i++) {
    const at = 1_700_000_000_000 + i * 10_000;
    snapshot.items.push(
      { kind: "user", id: "u" + i, at, content: [{ type: "text", text: "Check " + i }] },
      { kind: "agent", id: "a" + i, at: at + 500, text: "Done " + i, endsTurn: true },
    );
  }
  const samples = [];
  for (let seq = 1; seq <= 35; seq++) {
    const start = performance.now();
    const store = sessionSnapshotToStreamStore("thread", snapshot, {
      streamingReplies: [{ id: "current", text: "live".repeat(seq) }],
      seq,
    });
    const span = performance.measure("med.project", { start });
    if (seq > 5) samples.push([span.startTime, span.duration]);
    expect(store.turns).toHaveLength(1001);
    expect(store.turns.at(-1)?.blocks[0]).toMatchObject({ text: "live".repeat(seq) });
  }
  performance.clearMeasures("med.project");
  console.log("med.project [startMs, durationMs]", JSON.stringify(samples));
});
