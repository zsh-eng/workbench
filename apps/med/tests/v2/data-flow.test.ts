import { describe, expect, it } from "vite-plus/test";
import {
  noteLinkFollowed,
  noteLoaded,
  noteRequested,
  type MainMode,
} from "@/v2/behaviors/main-mode";
import { refreshDelay, seenMarkToSend } from "@/v2/behaviors/refresh";
import { createRevisionChain } from "@/v2/behaviors/revision-chain";
import {
  createSidebarListState,
  sidebarListReducer,
  type SidebarItem,
} from "@/v2/behaviors/sidebar-list";
import {
  emptyThreadHistory,
  stepThreadHistory,
  syncThreadHistory,
  THREAD_HISTORY_LIMIT,
  type ThreadHistoryState,
} from "@/v2/behaviors/thread-history";
import { collectVaultNotes, type VaultNote } from "@/v2/behaviors/vault-notes";

// The rules behind the `/v2` window's data flow (src/v2/PROGRESS.md, "Data flow faults").

describe("v2 review note revisions", () => {
  interface Notes {
    revision: number;
    notes: string[];
  }
  /** A host with the rule of src/host/notes.ts: a write with a stale revision is refused. */
  function host() {
    let state: Notes = { revision: 0, notes: [] };
    const expected: number[] = [];
    return {
      expected,
      read: () => state,
      async write(expectedRevision: number, note: string): Promise<Notes> {
        expected.push(expectedRevision);
        await Promise.resolve();
        if (expectedRevision !== state.revision) throw new Error("stale-notes");
        state = { revision: state.revision + 1, notes: [...state.notes, note] };
        return state;
      },
    };
  }

  it("sends each write with the revision that the write before it gave", async () => {
    const notes = host();
    const chain = createRevisionChain(notes.read());
    // Two comments before the first answer: at render time both saw revision 0.
    const first = chain.write((revision) => notes.write(revision, "one"));
    const second = chain.write((revision) => notes.write(revision, "two"));
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(notes.expected).toEqual([0, 1]);
    expect(chain.latest()).toEqual({ revision: 2, notes: ["one", "two"] });
  });

  it("goes on after a write that failed, and takes the host's newer state", async () => {
    const notes = host();
    const chain = createRevisionChain(notes.read());
    // Another window wrote first.
    await notes.write(0, "theirs");
    let observed: boolean | undefined;
    const refused = chain.write(async (revision) => {
      try {
        return await notes.write(revision, "mine");
      } catch (error) {
        // As the Review panel does: read the notes again, inside the write's turn.
        observed = chain.observe(notes.read());
        throw error;
      }
    });
    const queued = chain.write((revision) => notes.write(revision, "next"));
    await expect(refused).rejects.toThrow("stale-notes");
    expect(observed).toBe(true);
    await expect(queued).resolves.toEqual({ revision: 2, notes: ["theirs", "next"] });
    expect(notes.expected).toEqual([0, 0, 1]);
  });

  it("drops a read that is older than the last answer", async () => {
    const notes = host();
    const chain = createRevisionChain(notes.read());
    const early = notes.read();
    await chain.write((revision) => notes.write(revision, "one"));
    expect(chain.observe(early)).toBe(false);
    expect(chain.latest().notes).toEqual(["one"]);
  });
});

describe("v2 main column and late notes", () => {
  const a = { vaultId: "v", vaultName: "Vault", path: "A.md" };
  const b = { vaultId: "v", vaultName: "Vault", path: "B.md" };
  const thread: MainMode = { kind: "thread" };

  it("shows a note's text only while the column still waits for that note", () => {
    const waiting = noteRequested(a);
    expect(noteLoaded(waiting, a, "text")).toEqual({
      kind: "note",
      ...a,
      text: "text",
      loading: false,
    });
    // The user went back to the thread, or opened another note, before the text came.
    expect(noteLoaded(thread, a, "text")).toBe(thread);
    const other = noteRequested(b);
    expect(noteLoaded(other, a, "text")).toBe(other);
    // A second answer for a note that already shows changes nothing.
    const shown = noteLoaded(waiting, a, "text");
    expect(noteLoaded(shown, a, "again")).toBe(shown);
  });

  it("follows a link only while its note still shows", () => {
    const shown = noteLoaded(noteRequested(a), a, "[[B]]");
    expect(noteLinkFollowed(shown, a, b)).toEqual(noteRequested(b));
    expect(noteLinkFollowed(thread, a, b)).toBe(thread);
    const other = noteRequested(b);
    expect(noteLinkFollowed(other, a, { ...a, path: "C.md" })).toBe(other);
  });
});

describe("v2 thread history", () => {
  const live = (...ids: string[]) => new Set(ids);
  const visit = (ids: string[], all = live(...ids)) =>
    ids.reduce<ThreadHistoryState>(
      (state, id) => syncThreadHistory(state, id, all),
      emptyThreadHistory,
    );

  it("goes back and forward with no lock, and a new thread drops the places after it", () => {
    const all = live("a", "b", "c", "d");
    let state = visit(["a", "b", "c"], all);
    const back = stepThreadHistory(state, -1)!;
    expect(back.target).toBe("b");
    // The arrow shows `b`: the sync that follows changes nothing.
    state = syncThreadHistory(back.state, "b", all);
    expect(state).toBe(back.state);
    expect(stepThreadHistory(state, 1)?.target).toBe("c");
    state = syncThreadHistory(state, "d", all);
    expect(state).toEqual({ stack: ["a", "b", "d"], index: 2 });
    expect(stepThreadHistory(state, 1)).toBeNull();
    expect(stepThreadHistory(emptyThreadHistory, -1)).toBeNull();
  });

  it("takes out threads that are gone, so that an arrow never goes to one", () => {
    let state = visit(["a", "b", "a", "c"]);
    // `b` is archived: its two neighbours are one thread, and become one place.
    state = syncThreadHistory(state, "c", live("a", "c"));
    expect(state).toEqual({ stack: ["a", "c"], index: 1 });
    // The shown thread goes, and no thread shows yet: Back still goes to a live thread.
    state = syncThreadHistory(state, undefined, live("a"));
    expect(state).toEqual({ stack: ["a"], index: 0 });
    expect(stepThreadHistory(state, -1)).toBeNull();
  });

  it("is stable, and keeps the history while the list is unknown", () => {
    const state = visit(["a", "b"]);
    expect(syncThreadHistory(state, "b", live("a", "b"))).toBe(state);
    expect(syncThreadHistory(state, undefined, null)).toBe(state);
    // A shown thread that is not live gets no place, so render cannot loop.
    const pruned = syncThreadHistory(state, "b", live("a"));
    expect(pruned).toEqual({ stack: ["a"], index: 0 });
    expect(syncThreadHistory(pruned, "b", live("a"))).toBe(pruned);
  });

  it("keeps the newest places only", () => {
    const ids = Array.from({ length: THREAD_HISTORY_LIMIT + 5 }, (_, i) => `t${i}`);
    const state = visit(ids);
    expect(state.stack).toHaveLength(THREAD_HISTORY_LIMIT);
    expect(state.stack.at(-1)).toBe(ids.at(-1));
    expect(state.index).toBe(THREAD_HISTORY_LIMIT - 1);
  });
});

describe("v2 selection that waits for its thread", () => {
  const item = (id: string): SidebarItem => ({
    id,
    title: id,
    repoId: "r",
    repoName: "repo",
    pinned: false,
    unread: false,
    activity: "idle",
    updatedAt: 1,
  });

  it("restores a thread in either delivery order and releases it when archived again", () => {
    // The POST and the open-tabs stream are independent. Mix in unrelated
    // read marks, filtering and navigation before the next archive.
    let seed = 0x544142;
    const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 16;
    const other = [item("a"), item("b")];
    for (let run = 0; run < 1000; run++) {
      const target = item("restored-" + run);
      const open = [...other, target];
      let state = createSidebarListState(other, "b");
      let delivered = false;
      const update = () => {
        state = sidebarListReducer(state, {
          type: "replace-items",
          items: delivered ? open : other,
        });
      };
      const streamFirst = next() % 2 === 0;
      for (const stream of [streamFirst, !streamFirst]) {
        if (stream) {
          delivered = true;
          update();
        } else {
          state = sidebarListReducer(state, { type: "select", id: target.id, awaited: true });
        }
        const count = next() % 5;
        for (let j = 0; j < count; j++) {
          if (next() % 2) update();
          else state = sidebarListReducer(state, { type: "set-filter", query: String(next()) });
        }
      }
      expect(state.selectedId).toBe(target.id);
      const navigate = next() % 2 === 0;
      if (navigate) state = sidebarListReducer(state, { type: "select", id: "b" });
      delivered = false;
      update();
      expect(state.selectedId).toBe(navigate ? "b" : "a");
    }
  });

  it("stays on the awaited thread until the list has it, and moves to no other thread", () => {
    let state = createSidebarListState([item("a"), item("b")], "b");
    // A new thread is selected before the stream sends it.
    state = sidebarListReducer(state, { type: "select", id: "new", awaited: true });
    state = sidebarListReducer(state, { type: "replace-items", items: [item("a"), item("b")] });
    expect(state.selectedId).toBe("new");
    expect(state.awaitedId).toBe("new");
    state = sidebarListReducer(state, {
      type: "replace-items",
      items: [item("new"), item("a"), item("b")],
    });
    expect(state.selectedId).toBe("new");
    // The row is there: the wait is over, and the thread can leave the list.
    expect(state.awaitedId).toBeNull();
    state = sidebarListReducer(state, { type: "replace-items", items: [item("a"), item("b")] });
    expect(state.selectedId).toBe("a");
  });

  it("moves off a thread that is gone when no selection waits", () => {
    let state = createSidebarListState([item("a"), item("b")], "b");
    // A thread that the list lacks, and that is not awaited, does not take the selection.
    expect(sidebarListReducer(state, { type: "select", id: "gone" })).toBe(state);
    state = sidebarListReducer(state, { type: "replace-items", items: [item("a")] });
    expect(state.selectedId).toBe("a");
  });

  it("gives the selection to the user when they move it while a thread is awaited", () => {
    let state = createSidebarListState([item("a"), item("b")], "b");
    state = sidebarListReducer(state, { type: "select", id: "new", awaited: true });
    state = sidebarListReducer(state, { type: "select", id: "a" });
    expect(state.awaitedId).toBeNull();
    state = sidebarListReducer(state, {
      type: "replace-items",
      items: [item("new"), item("a"), item("b")],
    });
    expect(state.selectedId).toBe("a");
    // A select of a thread that is gone ends the wait too: the list takes the selection back.
    state = sidebarListReducer(state, { type: "select", id: "newer", awaited: true });
    state = sidebarListReducer(state, { type: "select", id: "gone" });
    expect(state.selectedId).toBe("newer");
    state = sidebarListReducer(state, { type: "replace-items", items: [item("a"), item("b")] });
    expect(state.selectedId).toBe("a");
  });
});

describe("v2 reads and read marks", () => {
  it("reads at once the first time, then at most once each pause", () => {
    expect(refreshDelay(null, 5000, 4000)).toBe(0);
    expect(refreshDelay(5000, 6000, 4000)).toBe(3000);
    // Not a debounce: more changes do not move the read later.
    expect(refreshDelay(5000, 8900, 4000)).toBe(100);
    expect(refreshDelay(5000, 20_000, 4000)).toBe(0);
  });

  it("sends a read mark once for each change of the shown thread", () => {
    const idle = { working: false, updatedAt: 10, seen: 5 };
    expect(seenMarkToSend(idle, undefined, undefined)).toBe(10);
    // The list changed again before the host had the mark: no second post.
    expect(seenMarkToSend(idle, undefined, 10)).toBeNull();
    expect(seenMarkToSend({ ...idle, updatedAt: 11 }, undefined, 10)).toBe(11);
    expect(seenMarkToSend({ ...idle, seen: 10 }, undefined, undefined)).toBeNull();
    expect(seenMarkToSend({ ...idle, working: true }, undefined, undefined)).toBeNull();
    // The user marked this change unread: it stays unread; the next change does not.
    expect(seenMarkToSend(idle, 10, undefined)).toBeNull();
    expect(seenMarkToSend({ ...idle, updatedAt: 11 }, 10, undefined)).toBe(11);
  });
});

describe("v2 vault notes", () => {
  const vault = (id: string) => ({ id, name: id.toUpperCase() });
  const note = (vaultId: string, path: string): VaultNote => ({
    vaultId,
    vaultName: vaultId.toUpperCase(),
    path,
    title: path.split("/").at(-1)!.replace(/\.md$/, ""),
  });

  it("keeps a vault's notes when its read fails, and lists the other vaults", () => {
    const first = collectVaultNotes(
      [],
      [
        { vault: vault("a"), files: ["One.md", "img.png", "dir/Two.md"] },
        { vault: vault("b"), files: ["Three.md"] },
      ],
    );
    expect(first).toEqual([note("a", "One.md"), note("a", "dir/Two.md"), note("b", "Three.md")]);
    // Vault `a` fails, vault `b` gains a note, vault `c` is new.
    const second = collectVaultNotes(first, [
      { vault: vault("a"), files: null },
      { vault: vault("b"), files: ["Three.md", "Four.md"] },
      { vault: vault("c"), files: null },
    ]);
    expect(second).toEqual([
      note("a", "One.md"),
      note("a", "dir/Two.md"),
      note("b", "Three.md"),
      note("b", "Four.md"),
    ]);
    // A vault that is not registered now loses its notes.
    expect(collectVaultNotes(second, [{ vault: vault("b"), files: null }])).toEqual([
      note("b", "Three.md"),
      note("b", "Four.md"),
    ]);
  });

  it("gives the same list back when a read changes nothing", () => {
    const first = collectVaultNotes([], [{ vault: vault("a"), files: ["One.md"] }]);
    expect(collectVaultNotes(first, [{ vault: vault("a"), files: ["One.md"] }])).toBe(first);
    expect(collectVaultNotes(first, [{ vault: vault("a"), files: null }])).toBe(first);
  });
});
