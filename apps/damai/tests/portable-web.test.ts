import "fake-indexeddb/auto";
import { expect, it, onTestFinished } from "vite-plus/test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault/store";
import { archive, readArchive } from "../src/vault/archive";
import { newNote, newAsset, sha, changeText, trashEntry } from "../src/vault/records";

it("takes a portable browser snapshot and restores it through the CLI and back", async () => {
  const folder = mkdtempSync(join(tmpdir(), "dmv-interop-"));
  const source = await Vault.open(crypto.randomUUID()),
    dest = await Vault.open(crypto.randomUUID());
  onTestFinished(() => {
    source.close();
    dest.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const cli = fileURLToPath(new URL("../scripts/cli.ts", import.meta.url));
  const run = (command: string, path: string) =>
    execFileSync("bun", [cli, command, join(folder, path), "--home", join(folder, "db")]);
  const blob = new Blob(["a binary file\x00"]);
  const digest = await sha(await blob.arrayBuffer());
  const asset = newAsset(
    "a.bin",
    { digest, size: blob.size, type: "application/octet-stream" },
    "author",
  );
  const note = await changeText(newNote("Books.md", "Read", "author"), "Read more", "author");
  const trash = trashEntry(newNote("Trash.md", "old", "author"), true, "author");
  await source.commit([asset, note, trash], { files: new Map([[digest, blob]]) });
  const latest = await changeText(note, "Read much more", "author");
  await source.commit([latest]);
  expect((await source.history(note.id))[0].text).toBe("Read more");
  await source.connect({ id: "do-not-copy", label: "private" }, "https://hub.invalid");
  const file = await archive(source, { theme: "light" });
  expect(await file.text()).not.toContain("do-not-copy");
  writeFileSync(join(folder, "export.damai"), new Uint8Array(await file.arrayBuffer()));
  run("restore-backup", "export.damai");
  run("backup", "roundtrip.damai");
  const fromCLI = readFileSync(join(folder, "roundtrip.damai"));
  const { settings, entries, files, checkpoints } = await readArchive(new Blob([fromCLI]));
  expect(settings.theme).toBe("light");
  await dest.commit(entries, { origin: "pull", files, checkpoints });
  expect(dest.entries.get(note.id)).toEqual(latest);
  expect(await dest.history(note.id)).toEqual(await source.history(note.id));
  expect(dest.entries.get(trash.id)).toEqual(trash);
  expect(await (await dest.object(digest))!.text()).toBe(await blob.text());
  expect(await dest.binding()).toBeUndefined();
  expect(await dest.count()).toBe(0);
  fromCLI[50] ^= 1;
  await expect(readArchive(new Blob([fromCLI]))).rejects.toThrow("corrupt");
  await expect(readArchive(file.slice(0, -4))).rejects.toThrow("corrupt");
});
