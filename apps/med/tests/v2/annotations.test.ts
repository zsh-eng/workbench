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
  expect(annotatedPrompt(prompt.replaceAll("\n", ""))).toEqual({
    annotations: entries,
    request: "",
  });
  expect(annotatedPrompt(prompt + "Check both")).toEqual({
    annotations: entries,
    request: "Check both",
  });
  for (const other of [
    "Just an example\n" + prompt,
    '# Response annotations:\nWhat is wrong with this example?\n```xml\n<response-annotations>\n[{"text":"A"}]\n</response-annotations>\n```',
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

const quote =
  "[Assistant quote](t3-citation://v1/local/thread/message?text=North+%26+South&start=1&end=14&prefix=&suffix=&comment=Check+both%3F)";
const single = wrap(
  JSON.stringify([{ text: "A </response-annotations> tag", annotation: "Check it" }]),
).replaceAll("## ", "# ");
it.each(["claude-demo", "acp-agy-demo", "codex-demo", "pi-demo"])(
  "uses intact prompt metadata in %s, regardless of the agent",
  (id) => {
    const { turns } = sessionSnapshotToStreamStore(id, {
      toolCalls: 0,
      plan: [],
      running: false,
      items: [
        {
          id: "1",
          kind: "user",
          at: 1,
          content: [{ type: "text", text: single + "Please review" }],
        },
        { id: "2", kind: "agent", at: 2, text: 'Checked. :codex-annotation{index="1"}' },
        {
          id: "3",
          kind: "user",
          at: 3,
          content: [{ type: "text", text: quote + "\nCheck the timetable." }],
        },
      ],
    });
    expect(turns[0]!.annotations).toEqual([
      { text: "A </response-annotations> tag", annotation: "Check it" },
    ]);
    expect(turns[1]!.annotations).toEqual(turns[0]!.annotations);
    expect(turns[2]!.annotations).toEqual([{ text: "North & South", annotation: "Check both?" }]);
    expect(extractTurnSearchText(turns[2]!)).toContain("Check the timetable.");
    expect(extractTurnSearchText(turns[2]!)).not.toContain("t3-citation");
  },
);
it("keeps T3 quotes ordered and leaves examples, ambiguous text and malformed citations alone", () => {
  expect(annotatedPrompt(quote + " " + quote.replace("&comment=Check+both%3F", ""))).toEqual({
    annotations: [
      { text: "North & South", annotation: "Check both?" },
      { text: "North & South", annotation: null },
    ],
    request: "",
  });
  for (const text of [
    "Quote: " + quote,
    "North & South\nComment: Check both?",
    quote.replace("v1", "v2"),
    quote.replace("start=1", "start=20"),
    quote.replace("prefix=", "text=wrong"),
    quote.replace("local/thread", "local"),
    quote.slice(0, -2),
    "`" + quote + "`",
  ])
    expect(annotatedPrompt(text)).toBeUndefined();
});

it("shows Claude Desktop's location, preserves the original and rejects mismatched fences", () => {
  const source = `[Artifact comment sent to Claude]
Artifact: example

=== BEGIN ARTIFACT COMMENT 0123456789abcdef ===
> Check the pier.
> Is it still open?
=== END ARTIFACT COMMENT 0123456789abcdef ===

<comment-anchor-context source="artifact content: test">
Location: Map › &quot;North&quot;
Anchor detail: pier
</comment-anchor-context>

Extra request.`;
  expect(annotatedPrompt(source)?.annotations).toEqual([
    {
      text: 'Map › "North"',
      annotation: "Check the pier.\nIs it still open?",
      artifactPrompt: source,
    },
  ]);
  expect(
    annotatedPrompt(source.replace("END ARTIFACT COMMENT 0", "END ARTIFACT COMMENT 1")),
  ).toBeUndefined();
  expect(annotatedPrompt("Example:\n" + source)).toBeUndefined();
});
