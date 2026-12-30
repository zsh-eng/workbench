import { expect, it } from "vite-plus/test";
import { createReplyBox, type ReplyDrafts, type ReplyBox } from "@/v2/behaviors/reply-box";
import { serializeTokenInput } from "@/v2/behaviors/token-input";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function type(box: ReplyBox, text: string) {
  box.dispatch({ type: "set-draft", text });
}
const offline = () => {
  throw new Error("Offline");
};

it("keeps paragraph breaks, indentation and references in their original order", () => {
  const box = createReplyBox("a");
  type(box, "Read these files:\n\n@");
  box.dispatch({
    type: "insert-token",
    fromTrigger: true,
    option: { kind: "file", id: "file", label: "Index", value: "index.ts" },
  });
  type(box, "\n\n  1. Check this.\n  2. Then that.");
  expect(serializeTokenInput(box.read().active.input).text).toBe(
    "Read these files:\n\n@index.ts\n\n  1. Check this.\n  2. Then that.",
  );
});

it("preserves blank lines when quoting another reply", () => {
  const box = createReplyBox("a");
  const quote = () =>
    box.dispatch({
      type: "insert-token",
      option: { kind: "quote", id: "source", label: "Source", value: "Article" },
    });
  quote();
  type(box, "\n\nSecond paragraph");
  quote();
  type(box, "\n\n");
  quote();
  expect(serializeTokenInput(box.read().active.input).text).toBe(
    "<quote>Article</quote>\n\nSecond paragraph <quote>Article</quote>\n\n<quote>Article</quote>",
  );
});

it("restores an unconfirmed reply in its own window and retries the same ID", async () => {
  const drafts: ReplyDrafts = new Map();
  const box = createReplyBox("a", drafts);
  const ids: string[] = [];
  type(box, "First");
  await box.send((_, id) => {
    ids.push(id);
    offline();
  });
  expect(drafts.get("a")).toBe(box);
  expect(box.read().active.error).toBe("Offline");
  expect(box.read().active.input.draftText).toBe("First");
  expect(drafts.has("b")).toBe(false);
  await box.send((_, id) => {
    ids.push(id);
  });
  expect(ids[0]).toBeTruthy();
  expect(ids[0]).toBe(ids[1]);
  expect(drafts.size).toBe(0);
});

it("assigns an edited reply its own identity", async () => {
  const box = createReplyBox("a");
  type(box, "First");
  await box.send(offline);
  const failed = box.read().active.retry;
  type(box, "First, edited");
  expect(box.read().active.error).toBeUndefined();
  await box.send(offline);
  expect(box.read().active.retry?.id).not.toBe(failed?.id);
});

it("keeps the next reply intact through an earlier failure, even after switching threads", async () => {
  const drafts: ReplyDrafts = new Map();
  const box = createReplyBox("a", drafts);
  type(box, "Earlier");
  const gate = deferred();
  const sent = box.send(() => gate.promise);
  expect(box.read().active.input.draftText).toBe("");
  expect(drafts.get("a")).toBe(box);
  type(box, "Later");
  gate.reject(new Error("Offline"));
  await sent;
  expect(box.read().active.input.draftText).toBe("Later");
  expect(box.read().saved).toHaveLength(1);
  box.swap();
  expect(box.read().active.input.draftText).toBe("Earlier");
  expect(box.read().active.error).toBe("Offline");
  await box.send(() => {});
  expect(drafts.get("a")).toBe(box);
  box.swap();
  expect(box.read().active.input.draftText).toBe("Later");
  expect(box.read().saved).toEqual([]);
  await box.send(() => {});
  expect(drafts.size).toBe(0);
});

it("preserves submission order across a switch until the last acknowledgment", async () => {
  const drafts: ReplyDrafts = new Map();
  const box = createReplyBox("a", drafts);
  const first = deferred();
  const order: string[] = [];
  type(box, "First");
  const sent = box.send(({ text }) => {
    order.push(text);
    return first.promise;
  });
  type(box, "Second");
  const second = box.send(({ text }) => {
    order.push(text);
  });
  await Promise.resolve();
  expect(box.read().sending).toBe(2);
  expect(order).toEqual(["First"]);
  expect(drafts.get("a")).toBe(box);
  type(box, "Third");
  first.resolve();
  await Promise.all([sent, second]);
  expect(box.read().sending).toBe(0);
  expect(order).toEqual(["First", "Second"]);
  expect(box.read().active.input.draftText).toBe("Third");
  type(box, "");
  expect(drafts.size).toBe(0);
});

it("uses the same ID after undo or a trailing space, and a fresh one for a recorded failure", async () => {
  const box = createReplyBox("a");
  type(box, "Earlier");
  await box.send(offline);
  const original = box.read().active.retry?.id;
  expect(original).toBeTruthy();
  type(box, "Earlier text");
  box.dispatch({ type: "undo" });
  await box.send(offline);
  expect(box.read().active.retry?.id).toBe(original);
  type(box, "Earlier ");
  const attempts: string[] = [];
  await box.send(async (_, id) => {
    attempts.push(id);
    return { failed: "Agent refused" };
  });
  expect(box.read().active.error).toBe("Agent refused");
  await box.send((_, id) => {
    attempts.push(id);
  });
  expect(attempts[0]).toBe(original);
  expect(attempts[1]).not.toBe(original);
});
