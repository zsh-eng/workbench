import { expect, it } from "vite-plus/test";
import { sessionSnapshotToStreamStore } from "@/v2/app/daemon-adapter";
import { annotatedPrompt } from "@/v2/behaviors/annotations";
import { extractTurnSearchText } from "@/v2/behaviors/stream-store";
import { foldTurn } from "@/v2/behaviors/turn-work";
const entries = [{ text: "Which station?", annotation: "Dover", id: "one" }, { text: "Forecast" }];
const wrap = (json: string) =>
  `## Response annotations:\nInstructions.\n<response-annotations>\n${json}\n</response-annotations>\n\n## My request:\n`;
it("unwraps complete envelopes, with or without a separate request", () => {
  const prompt = wrap(JSON.stringify(entries));
  expect(annotatedPrompt(prompt)).toEqual({ annotations: entries, request: "" });
  expect(annotatedPrompt(prompt + "Check both")).toEqual({
    annotations: entries,
    request: "Check both",
  });
  for (const other of [
    "Just an example\n" + prompt,
    wrap("[]"),
    wrap("[broken]"),
    wrap('[{"text":3}]'),
    prompt.slice(0, 60),
  ])
    expect(annotatedPrompt(other)).toBeUndefined();
});
it("associates references with one turn and folds only completed work", () => {
  const snapshot = sessionSnapshotToStreamStore("codex-demo", {
    toolCalls: 0,
    plan: [],
    running: true,
    items: [
      {
        id: "1",
        at: 1,
        kind: "user",
        content: [{ type: "text", text: wrap(JSON.stringify(entries)) }],
      },
      { id: "2", at: 2, kind: "agent", text: "Checking", commentary: true },
      { id: "3", at: 3, kind: "agent", text: "Done" },
      { id: "4", at: 4, kind: "user", content: [{ type: "text", text: "Next" }] },
      { id: "5", at: 5, kind: "agent", text: "Looking", commentary: true },
    ],
  });
  const [prompt, answer, , next] = snapshot.turns;
  expect(extractTurnSearchText(prompt!)).toContain("Dover");
  expect(extractTurnSearchText(prompt!)).not.toContain("Instructions");
  expect(answer!.annotations).toEqual(entries);
  expect(foldTurn(answer!, false).shown).toEqual([answer!.blocks[1]]);
  expect(next!.annotations).toBeUndefined();
  expect(foldTurn(next!, true).shown).toEqual(next!.blocks);
  expect(foldTurn(next!, false).shown).toEqual(next!.blocks);
});
