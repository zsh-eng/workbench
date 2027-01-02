// Replay a write schedule and compare visible paths with a simple model
// and a fresh database restored from the framed archive at each checkpoint.
import "fake-indexeddb/auto";
import { archive as browserArchive, readArchive } from "../src/vault/archive";
import { Vault } from "../src/vault/store";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeText, newAsset, newNote, renameEntry, trashEntry } from "../src/vault/records";
import { decodeNote, encodeNote } from "../src/vault/transfer";
import { backup, restoreBackup, verifyBackup } from "../scripts/hub-backup";
import { digest, HubStore } from "../scripts/hub-db";
import { mirror } from "../scripts/hub-mirror";

process.umask(0o077);
const seed = Number(process.env.DAMAI_HUB_SEED ?? 7);
const count = Number(process.env.DAMAI_HUB_CASES ?? 8);
assert(seed >>> 0 === seed && Number.isInteger(count) && count >= 1 && count <= 10000);
const root = mkdtempSync(join(tmpdir(), "damai-portable-"));
function checkMirror(dir: string, model: Map<string, string>) {
  const names = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
    (name) => !name.startsWith(".") && statSync(join(dir, name)).isFile(),
  );
  assert.deepEqual(names.sort(), [...model.keys()].sort());
  for (const [path, body] of model) assert.equal(readFileSync(join(dir, path), "utf8"), body);
}
async function schedule(initial: number) {
  let seed = initial;
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const home = join(root, "hub" + initial),
    target = join(root, "mirror" + initial);
  let db = new HubStore(home);
  try {
    const ids: string[] = [];
    const model = new Map<string, string>();
    for (let i = 0; i < 32; i++) {
      const word = ["雪", "🫖", "हिन्दी", "[x]", "\n", "Tea", "_"][pick(7)]!;
      const name = "Folder" + pick(5) + "/" + i + ".md";
      switch (ids.length ? pick(6) : 0) {
        case 0: {
          const note = newNote(name, word, "desktop", i);
          await db.commit(undefined, note);
          ids.push(note.id);
          model.set(name, word);
          break;
        }
        case 1:
          db.close();
          db = new HubStore(home);
          break;
        default: {
          const row = db.find(ids[pick(ids.length)]!);
          const { entry } = row;
          const next = entry.deleted
            ? trashEntry(entry, false, db.actor, i)
            : pick(4) === 0
              ? renameEntry(entry, name, db.actor, i)
              : pick(4) === 1
                ? trashEntry(entry, true, db.actor, i)
                : await changeText(entry, entry.text + word, db.actor, i);
          const saved = await db.commit(row, next);
          model.delete(entry.path);
          if (!next.deleted) model.set(next.path, next.text);
          // Replay a dropped response. No new sequence or duplicate history.
          await db.merge([next]);
          assert.equal(db.head(), saved.seq);
          break;
        }
      }
      if (i % 8 === 7 || pick(4) === 0) {
        mirror(db, target);
        checkMirror(target, model);
        assert.equal(mirror(db, target).written, 0);
      }
      if (i % 16 === 15) {
        const file = join(root, "archive" + initial + "-" + i);
        const copy = join(root, "copy" + initial + "-" + i);
        const stats = await backup(db, file);
        const result = await restoreBackup(file, copy);
        assert.equal(result.checksum, stats.checksum);
        const restored = new HubStore(copy);
        try {
          assert.notEqual(restored.actor, db.actor);
          assert.notEqual(restored.hub.id, db.hub.id);
          assert.deepEqual(
            restored.all(true).map((row) => row.entry),
            db.all(true).map((row) => row.entry),
          );
        } finally {
          restored.close();
        }
      }
    }
  } finally {
    db.close();
  }
}

async function archive() {
  const db = new HubStore(join(root, "source"));
  try {
    const bytes = Buffer.from([0, 1, 254, 255]);
    const unused = Buffer.alloc(0);
    for (const blob of [bytes, unused]) db.putBlob(digest(blob), blob);
    const asset = newAsset(
      "Picture.bin",
      { size: bytes.length, type: "application/octet-stream", digest: digest(bytes) },
      db.actor,
    );
    const base = newNote("Restored.md", "base", db.actor);
    const original = await changeText(base, "base plus edits", db.actor);
    const trashed = trashEntry(
      await changeText(newNote("Trash.md", "a", db.actor), "b", db.actor),
      true,
      db.actor,
    );
    await db.merge([asset, original, trashed]);
    db.configure({ version: 1, revision: 0, settings: { theme: "light", spellcheck: true } });
    const file = join(root, "backup");
    const stats = await backup(db, file);
    assert.equal(stats.entries, 3);
    assert.equal(stats.blobs, 2);
    const browser = await Vault.open(crypto.randomUUID());
    try {
      const decoded = await readArchive(Bun.file(file));
      await browser.commit(decoded.entries, { origin: "pull", files: decoded.files });
      assert.equal(await browser.count(), 0);
      assert.equal(browser.entries.get(trashed.id)?.snapshot, trashed.snapshot);
      assert.equal(await browser.binding(), undefined);
      const exportFile = join(root, "browser.damai");
      const encoded = await browserArchive(browser, decoded.settings);
      await Bun.write(exportFile, encoded);
      const browserHome = join(root, "browser-copy");
      await restoreBackup(exportFile, browserHome);
      const copy = new HubStore(browserHome);
      try {
        assert.deepEqual(
          copy.all(true).map((v) => v.entry),
          db.all(true).map((v) => v.entry),
        );
        assert.deepEqual(copy.config().settings, db.config().settings);
        assert.deepEqual(Buffer.from(copy.blob(digest(bytes))), bytes);
      } finally {
        copy.close();
      }
    } finally {
      browser.close();
    }
    const copy = join(root, "roundtrip");
    await restoreBackup(file, copy);
    const other = new HubStore(copy);
    try {
      assert.deepEqual(other.config(), db.config());
      assert.equal(other.find(trashed.id).entry.snapshot, trashed.snapshot);
      for (const data of [bytes, unused])
        assert.deepEqual(Buffer.from(other.blob(digest(data))), data);
      const stale = await changeText(base, "offline base", "phone");
      await other.merge([stale]);
      assert.equal(other.find(base.id).entry.text, "offline base plus edits");
    } finally {
      other.close();
    }
    // Exercise file integrity independently from the structural validation.
    const data = readFileSync(file);
    assert.equal(digest(data.subarray(0, -32)), stats.checksum);
    for (let i = 0; i < 48; i++) {
      const short = Buffer.from(data.subarray(0, Math.floor((i * data.length) / 48)));
      const broken = join(root, "bad");
      writeFileSync(broken, short);
      await assert.rejects(verifyBackup(broken));
      const changed = Buffer.from(data);
      changed[Math.floor((i * data.length) / 48)] ^= 4;
      writeFileSync(broken, changed);
      await assert.rejects(verifyBackup(broken));
    }
    for (const bytes of [Buffer.concat([data, Buffer.from("trailing")]), data.subarray(0, -1)]) {
      const broken = join(root, "bad");
      writeFileSync(broken, bytes);
      const target = join(root, "unexpected");
      await assert.rejects(restoreBackup(broken, target));
      assert(!existsSync(target));
    }
    const corrupt = Buffer.from(data.subarray(0, -32));
    const offset = corrupt.indexOf("Restored.md");
    assert(offset > 0);
    corrupt.write("../badxx.md", offset);
    const unsafe = join(root, "unsafe");
    writeFileSync(unsafe, Buffer.concat([corrupt, Buffer.from(digest(corrupt), "hex")]));
    await assert.rejects(verifyBackup(unsafe));
  } finally {
    db.close();
  }
}

async function gitAndConflicts() {
  const db = new HubStore(join(root, "owner"));
  const dir = join(root, "view");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  try {
    const bytes = new TextEncoder().encode("\ufeffA\r\nB\nC\rD");
    const note = decodeNote("Map/年.md", bytes.buffer, db.actor, 1);
    const second = newNote("-list[?].md", "two", db.actor);
    await db.merge([note, second]);
    const first = mirror(db, dir, true);
    assert.equal(first.commit, git("rev-parse", "HEAD"));
    assert.equal(git("status", "--porcelain"), "");
    assert.equal(mirror(db, dir, true).commit, first.commit);
    const path = join(dir, note.path);
    assert.deepEqual(new Uint8Array(readFileSync(path)), bytes);
    const inode = statSync(path).ino;
    writeFileSync(join(dir, "Other.md"), "external");
    writeFileSync(path, "a private external edit");
    const renamed = renameEntry(second, "List.md", db.actor);
    await db.merge([renamed]);
    mirror(db, dir, true);
    assert.equal(inode, statSync(path).ino);
    assert.equal(git("rev-list", "--count", "HEAD"), "2");
    assert.equal(readFileSync(path, "utf8"), "a private external edit");
    assert.equal(git("rev-parse", "HEAD:" + note.path), git("rev-parse", "HEAD^:" + note.path));
    writeFileSync(path, bytes);
    assert.equal(git("status", "--porcelain"), "?? Other.md");
    git("add", "Other.md");
    await db.merge([trashEntry(renamed, true, db.actor)]);
    assert.throws(() => mirror(db, dir, true));
    assert.equal(git("diff", "--cached", "--name-only"), "Other.md");
    git("restore", "--staged", "Other.md");
    mirror(db, dir, true);
    assert(!existsSync(join(dir, "List.md")));
    assert.equal(git("rev-list", "--count", "HEAD"), "3");
    const changed = await changeText(note, "new", db.actor);
    await db.merge([changed]);
    writeFileSync(path, "outside");
    assert.throws(() => mirror(db, dir, true));
    assert.equal(readFileSync(path, "utf8"), "outside");
    writeFileSync(path, encodeNote(note));
    mirror(db, dir, true);
    const existing = newNote("Other.md", "external", db.actor);
    await db.merge([existing]);
    assert.throws(() => mirror(db, dir, true));
    await db.merge([trashEntry(existing, true, db.actor)]);
    mirror(db, dir, true);
    assert.equal(readFileSync(join(dir, "Other.md"), "utf8"), "external");
    assert.equal(
      JSON.parse(readFileSync(join(dir, ".damai", "index.json"), "utf8")).cursor,
      db.head(),
    );
    const outside = join(root, "outside");
    writeFileSync(outside, "secret");
    symlinkSync(outside, join(dir, "linked.md"));
    await db.merge([newNote("linked.md", "bad", db.actor)]);
    assert.throws(() => mirror(db, dir, true));
    assert.equal(readFileSync(outside, "utf8"), "secret");
  } finally {
    db.close();
  }
}
try {
  await archive();
  await gitAndConflicts();
  for (let i = 0; i < count; i++) {
    try {
      await schedule(seed + i);
    } catch (error) {
      console.error("Replay DAMAI_HUB_SEED=" + (seed + i) + " DAMAI_HUB_CASES=1");
      throw error;
    }
  }
  console.log(JSON.stringify({ seed, count, steps: count * 32, ok: true }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
