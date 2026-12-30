import { expect, it } from "vite-plus/test";
import { Writing } from "../src/notes/document";
import { newRow, type NoteHead } from "../src/model";

function head(revision: string, state: Uint8Array): NoteHead {
  return {
    ...newRow("writer"),
    revision,
    noteId: "note",
    state: Buffer.from(state).toString("base64"),
  };
}
const inline = {
  file: async () => {
    throw Error("Unexpected file read");
  },
};

it("replays local drafts with the complete, mergeable history, including old snapshots", async () => {
  const seed = "Sea 🌊 and shore.\n".repeat(8000);
  const local = await Writing.open(seed);
  const remote = local.fork();
  local.text.delete(0, 3);
  local.text.insert(0, "Ocean");
  remote.text.insert(remote.text.length, "High tide.");
  for (const state of [local.draft(), local.snapshot()]) {
    const resumed = await Writing.open("", state);
    expect(resumed.value()).toBe("Ocean" + seed.slice(3));
    await resumed.receive(inline, [head("remote", remote.snapshot())]);
    expect(resumed.value()).toBe("Ocean" + seed.slice(3) + "High tide.");
    resumed.dispose();
  }
  remote.dispose();
  local.dispose();
});

it("rejects a draft missing its base instead of silently opening an empty editor", async () => {
  const source = await Writing.open("Sea");
  const from = source.doc.version();
  source.text.insert(3, " and shore.");
  const partial = source.doc.export({ mode: "update", from });
  await expect(Writing.open("", partial)).rejects.toThrow("Part of the note history is missing");
  from.free();
  source.dispose();
});

it("skips only saved echoes that include no unseen work from a racing tab", async () => {
  const local = await Writing.open("Seed");
  const isolated = local.fork();
  local.text.insert(0, "New ");
  local.doc.commit();
  expect(isolated.value()).toBe("Seed");
  local.acknowledge("own", isolated);
  expect(local.needs(head("own", isolated.snapshot()))).toBe(false);
  isolated.text.insert(4, " from elsewhere");
  isolated.doc.commit();
  local.acknowledge("merged", isolated);
  await local.receive(inline, [head("merged", isolated.snapshot())]);
  expect(local.value()).toBe("New Seed from elsewhere");
  isolated.dispose();
  local.dispose();
});

it("retries a failed or interrupted read without applying an edit mid-composition", async () => {
  const local = await Writing.open("Morning");
  const remote = local.fork();
  remote.text.insert(0, "Early ");
  const file = new Blob([new Uint8Array(remote.snapshot())]);
  const row: NoteHead = {
    ...newRow("writer"),
    noteId: "note",
    revision: "remote",
    state: { id: "xxh64:0011223344556677", name: "history.loro", type: file.type, size: file.size },
  };
  let ready = true;
  const events: string[] = [];
  const listener = { ready: () => ready, update: ({ by }: { by: string }) => events.push(by) };
  await expect(local.receive(inline, [row], listener)).rejects.toThrow("Unexpected file read");
  const reader = { file: async () => file };
  const loading = local.receive(reader, [row], listener);
  ready = false;
  await loading;
  expect(local.value()).toBe("Morning");
  expect(local.needs(row)).toBe(true);
  ready = true;
  await local.receive(reader, [row], listener);
  expect(local.needs(row)).toBe(false);
  local.text.insert(local.text.length, " light");
  local.doc.commit();
  expect(local.value()).toBe("Early Morning light");
  expect(events).toEqual(["import"]);
  remote.dispose();
  local.dispose();
});
