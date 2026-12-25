import { sessionSnapshotToStreamStore } from "@/v2/app/daemon-adapter";
import { useStreamedReplies } from "@/web/components/session/streamed-replies";
import type { SessionItem } from "@/web/data/session-store";
import type { Streaming } from "@/web/components/session/streamed-replies";
import { afterEach, expect, test } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { SessionThreadView } from "@/v2/primitives/SessionThreadView";
import { ThemeScope } from "@/v2/theme/ThemeScope";
import { cleanUp, frame } from "./session-fixture";

afterEach(cleanUp);

test("a selection in a growing reply is quoted in place, once, without an attachment", async () => {
  const root = frame({ width: "390px" });
  const sent: unknown[] = [];
  const words = "the  chosen words";
  function Sample({
    items,
    streaming,
    seq,
  }: {
    items: SessionItem[];
    streaming?: Streaming;
    seq: number;
  }) {
    const streamingReplies = useStreamedReplies(items, streaming, "partial");
    return (
      <ThemeScope theme="dark">
        <SessionThreadView
          triggerOptions={[]}
          store={sessionSnapshotToStreamStore(
            "sample",
            { items, running: !!streaming, plan: [], toolCalls: 0 },
            { seq, streamingReplies },
          )}
          onSend={(payload) => sent.push(payload)}
        />
      </ThemeScope>
    );
  }
  const draw = (seq: number, text: string, live = true) =>
    root.render(
      <Sample
        seq={seq}
        items={live || !text ? [] : [{ kind: "agent", id: "settled", text, at: 1, endsTurn: true }]}
        streaming={live ? { id: "message", text } : undefined}
      />,
    );
  draw(1, "Before the chosen words");
  const paragraph = page.getByText("Before the chosen words");
  await expect.element(paragraph).toBeVisible();
  const node = paragraph.element().firstChild!;
  const selected = "the chosen words";
  window.getSelection()!.setBaseAndExtent(node, 7, node, 7 + selected.length);
  const quote = page.getByRole("button", { name: "Quote", exact: true });
  await expect.element(quote).toBeVisible();
  draw(2, "Before the chosen words and more");
  await expect.element(page.getByText("Before the chosen words and more")).toBeVisible();
  expect(window.getSelection()?.toString()).toBe(selected);
  draw(3, "Before **the chosen words** and another line");
  await expect.element(page.getByText(selected, { exact: true })).toBeVisible();
  expect(window.getSelection()?.toString()).toBe(selected);
  draw(4, "", false);
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  expect(window.getSelection()?.toString()).toBe(selected);
  draw(5, "Before **the chosen words** and another line", false);
  await expect.element(page.getByRole("button", { name: "Quote reply" })).toBeVisible();
  expect(window.getSelection()?.toString()).toBe(selected);
  await quote.click();
  const input = page.getByRole("textbox");
  await expect.element(input).toHaveFocus();
  await input.fill("Why?");
  await page.getByRole("button", { name: "Send message" }).click();
  expect(sent).toEqual([{ text: `<quote>${selected}</quote> Why?`, tokens: [] }]);
  draw(6, `A line\n\n\`\`\`\n${words}\n\`\`\``, false);
  await expect.element(page.getByText("A line", { exact: true })).toBeVisible();
  const code = page.getByText(words, { exact: true });
  await expect.element(code).toBeVisible();
  window.getSelection()!.selectAllChildren(code.element());
  await expect.element(quote).toBeVisible();
  await page.getByRole("button", { name: "Quote reply" }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  expect(sent[1]).toEqual({ text: `<quote>${words}</quote>`, tokens: [] });
});

test("scrolling to Quote reply keeps the selected passage", async () => {
  const root = frame({ width: "390px" });
  const sent: unknown[] = [];
  const selected = "Only this sentence.";
  const text = selected + "\n\n" + "A longer paragraph in the rest of the reply.\n\n".repeat(18);
  root.render(
    <ThemeScope theme="dark">
      <SessionThreadView
        triggerOptions={[]}
        height={320}
        store={sessionSnapshotToStreamStore("sample", {
          items: [{ kind: "agent", id: "answer", text, at: 1, endsTurn: true }],
          running: false,
          plan: [],
          toolCalls: 0,
        })}
        onSend={(payload) => sent.push(payload)}
      />
    </ThemeScope>,
  );
  const paragraph = page.getByText(selected, { exact: true });
  await expect.element(paragraph).toBeVisible();
  const viewport = paragraph
    .element()
    .closest<HTMLElement>('[data-slot="thread-scroll-viewport"]')!;
  viewport.scrollTop = 0;
  window.getSelection()!.selectAllChildren(paragraph.element());
  const quote = page.getByRole("button", { name: "Quote", exact: true });
  await expect.element(quote).toBeVisible();
  viewport.scrollTop = viewport.scrollHeight;
  await expect.element(quote).not.toBeInTheDocument();
  expect(window.getSelection()?.toString().trim()).toBe(selected);
  await page.getByRole("button", { name: "Quote reply" }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  expect(sent).toEqual([{ text: `<quote>${selected}</quote>`, tokens: [] }]);
});
