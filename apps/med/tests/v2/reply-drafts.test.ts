import { expect, it, vi } from "vite-plus/test";
import { createReplyDrafts } from "@/v2/app/reply-drafts";
import { serializeTokenInput } from "@/v2/behaviors/token-input";

function tab(): Storage {
  const entries = new Map<string, string>();
  return {
    clear: () => entries.clear(),
    get length() {
      return entries.size;
    },
    key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
}

it("preserves references and paragraphs without the caret menu or deleted text", () => {
  const storage = tab();
  const shelf = createReplyDrafts(storage);
  const changed = vi.fn<() => void>();
  shelf.subscribe(changed);
  const box = shelf.open("a");
  box.dispatch({ type: "set-draft", text: "discard this" });
  box.dispatch({ type: "set-draft", text: "First line\n  See @" });
  box.dispatch({
    type: "insert-token",
    option: { id: "id", label: "Note", kind: "note", value: "Note.md" },
    fromTrigger: true,
  });
  box.dispatch({ type: "set-draft", text: "\n\nAnd @next" });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(storage.getItem(storage.key(0)!)).not.toContain("discard this");
  const after = createReplyDrafts(storage);
  expect(after.threads()).toEqual(new Set(["a"]));
  expect(after.open("b").read().active.input.draftText).toBe("");
  const again = after.open("a");
  const input = again.read().active.input;
  expect(serializeTokenInput(input)).toEqual(serializeTokenInput(box.read().active.input));
  expect(input.trigger).toBeNull();
  expect(input.past).toHaveLength(0);
  again.dispatch({ type: "clear", resetHistory: true });
  expect(storage.length).toBe(0);
  expect(after.threads().size).toBe(0);
});

it("keeps an unacknowledged message behind a newer draft and never submits it on reload", async () => {
  const storage = tab();
  const box = createReplyDrafts(storage).open("a");
  let original = "";
  box.dispatch({ type: "set-draft", text: "First" });
  void box.send((_, id) => {
    original = id;
    return new Promise(() => {});
  });
  await Promise.resolve();
  box.dispatch({ type: "set-draft", text: "Later" });
  const again = createReplyDrafts(storage).open("a");
  expect(again.read().sending).toBe(0);
  expect(again.read().active.input.draftText).toBe("Later");
  again.swap();
  expect(again.read().active.retry?.id).toBe(original);
  const attempts: string[] = [];
  await again.send((_, id) => {
    attempts.push(id);
  });
  expect(attempts).toEqual([original]);
  expect(createReplyDrafts(storage).open("a").read().active.input.draftText).toBe("Later");
});

it("keeps independent copies and delivery IDs when confirmations arrive out of time", async () => {
  const storage = tab();
  const box = createReplyDrafts(storage).open("a");
  const send = (text: string) => {
    box.dispatch({ type: "set-draft", text });
    return box.send(() => {
      throw new Error("No connection");
    });
  };
  const first = send("First");
  const second = send("Second");
  await Promise.all([first, second]);
  const again = createReplyDrafts(storage).open("a");
  const { active, saved } = again.read();
  expect(active.input.draftText).toBe("First");
  expect(saved.map((entry) => entry.input.draftText)).toEqual(["Second"]);
  expect(active.retry?.id).not.toBe(saved[0]?.retry?.id);
  again.dispatch({ type: "set-draft", text: "Revised" });
  expect(createReplyDrafts(storage).open("a").read().active.retry).toBeUndefined();
});

it("a malformed copy or a full tab cannot stop typing or sending", async () => {
  const storage = tab();
  const box = createReplyDrafts(storage).open("a");
  box.dispatch({ type: "set-draft", text: "Saved" });
  storage.setItem(storage.key(0)!, "{");
  const next = createReplyDrafts(storage);
  const current = next.open("a");
  expect(current.read().active.input.draftText).toBe("");
  storage.setItem = () => {
    throw new Error("Full");
  };
  current.dispatch({ type: "set-draft", text: "Keep this" });
  expect(next.open("a")).toBe(current);
  expect(current.read().temporary).toBe(true);
  const deliver = vi.fn<(draft: { text: string }) => void>();
  await current.send(deliver);
  expect(deliver.mock.calls[0]![0].text).toBe("Keep this");
  expect(storage.length).toBe(0);
  const denied = createReplyDrafts(null);
  denied.open("a").dispatch({ type: "set-draft", text: "Session only" });
  expect(denied.open("a").read().active.input.draftText).toBe("Session only");
});

it("never recovers an ordinary draft in place of a pending delivery at quota", async () => {
  const storage = tab();
  const save = storage.setItem;
  const box = createReplyDrafts(storage).open("x");
  box.dispatch({ type: "set-draft", text: "Keep one copy" });
  expect(storage.length).toBe(1);
  storage.setItem = (key, value) => {
    if (value.includes("retryId")) throw new Error("Quota");
    save(key, value);
  };
  await box.send(() => {
    throw new Error("Check the connection");
  });
  expect(box.read().active.error).toMatch(/connection/);
  expect(box.read().temporary).toBe(true);
  expect(createReplyDrafts(storage).open("x").read().active.input.draftText).toBe("");
});

it("keeps the identity of an unconfirmed message when only its error cannot fit", async () => {
  const storage = tab();
  const save = storage.setItem;
  storage.setItem = (key, value) => {
    if (value.includes("Too long")) throw new Error("Quota");
    save(key, value);
  };
  const box = createReplyDrafts(storage).open("x");
  box.dispatch({ type: "set-draft", text: "One copy" });
  await box.send(() => {
    throw new Error("Too long");
  });
  const retry = box.read().active.retry;
  expect(retry).toBeDefined();
  expect(createReplyDrafts(storage).open("x").read().active.retry).toEqual(retry);
});

it("keeps the intended delivery time across a retry, but starts fresh after an edit", async () => {
  const storage = tab();
  const box = createReplyDrafts(storage).open("x");
  const deliveries: { id: string; queue?: boolean }[] = [];
  const attempt = (body: { afterTurn?: boolean }, id: string) => {
    deliveries.push({ id, queue: body.afterTurn });
    throw new Error("Lost response");
  };
  box.dispatch({ type: "set-draft", text: "After this" });
  await box.send(attempt, true);
  const again = createReplyDrafts(storage).open("x");
  await again.send(attempt, false);
  expect(deliveries[1]).toEqual(deliveries[0]);
  expect(deliveries[1]?.queue).toBe(true);
  again.dispatch({ type: "set-draft", text: "Please change course" });
  await again.send(attempt, false);
  expect(deliveries[2]?.queue).toBeFalsy();
  expect(deliveries[2]?.id).not.toBe(deliveries[0]?.id);
});

it("recovers a recalled message behind a draft started in the meantime", () => {
  const storage = tab();
  const shelf = createReplyDrafts(storage);
  const box = shelf.open("x");
  const recalled = shelf.open("y");
  recalled.dispatch({ type: "set-draft", text: "Wait" });
  box.dispatch({ type: "set-draft", text: "Keep reading" });
  expect(box.recall(recalled.read().active)).toBe(false);
  const again = createReplyDrafts(storage).open("x");
  expect(again.read().active.input.draftText).toBe("Keep reading");
  again.swap();
  expect(again.read().active.input.draftText).toBe("Wait");
});
