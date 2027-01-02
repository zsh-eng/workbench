# Edit a folder on your Mac

For a standalone Mac app, see [Damai Desktop](DESKTOP.md). The instructions
below are for the browser and companion.

Use **Open Folder** for a directory that other tools edit. The Mac companion
serves the Damai browser editor over loopback. It reads and writes the selected
directory directly. **Import folder** still copies files into the current vault.

From the Workbench root, build the editor once and start the companion.

```sh
bun run heavy bun run build:damai
bun run damai:folder --open
```

Choose a folder in the Mac dialog. Cancelling exits before starting the server.
To skip the dialog, supply a specific directory.

```sh
bun run damai:folder --root "/absolute/path/to/Notes" --port 4278
```

Use `--open` to launch the browser, or open the **private URL** printed
when launching manually. Keep that link private. It contains a random
access key in the fragment. Damai removes the fragment from the address
bar, remembers the key on the local origin and sends it in a header on
each folder request. Restarting the companion invalidates the old key.
The default listener is `127.0.0.1:4278`.
Keep the process running until saves finish. Stop with Control-C. To change
folders, restart the companion and use the new launch link. Use separate ports for
simultaneous folders. Reuse the same browser profile, host and port to find
pending drafts after a restart.

Use a trusted Mac and an ordinary local notes directory. Start with a copy if
you use other sync software. The companion exposes the **contents of the entire
selected tree** to clients with that key, including attachments. It rejects
cross-origin browser requests. Its content security policy restricts fetches,
WebSockets, workers and embedded media to local resources. Opening a web link
on purpose still navigates to the destination. A launch key cannot protect
against another process with access to your account or browser profile.
Never tunnel this listener, publish it over the network or reuse a port
previously occupied by an untrusted app.

## What happens to my files?

- The editor reads UTF-8 Markdown and text files (`.md`, `.markdown`, `.txt`)
  up to 8 MiB each. Other files are attachments up to 128 MiB each. The
  directory tree combines file paths with empty folders. You can create a
  note in an existing empty folder without adding a placeholder file.
- Damai skips hidden entries, dependency folders (`node_modules`, `__pycache__`),
  symlinks, hard-linked files, unsafe names, unsupported encodings and oversized
  files. Obsidian settings and Git metadata stay untouched.
- Damai rebuilds search and backlinks on open. It keeps unconfirmed drafts in
  IndexedDB for crash recovery. Browser data and files on disk are plaintext.
  The folder backend has no Loro history, managed sync queue or cloud account.
- The browser checks for changes about every 650 ms while visible. The
  companion watches recursively and periodically compares metadata to recover
  missed events. **Settings → Sync and agents → Rescan** verifies file bytes.
  Large trees take time and memory because the first scan reads all supported
  files, including attachment bytes for hashing.
- Non-overlapping line edits can merge automatically. If an edit cannot be
  merged, look in `Recovered/` for the local text. Use **Compare** to see
  both versions when the original still exists. Folder renames leave links
  untouched. Review links after moving files.
- **Move to Trash** moves the file into `.damai-trash/<id>/<original path>`.
  This hidden directory is inside the selected folder and can be included by
  other backup or Git tools. Restore checks for an occupied destination first.
  Files removed by another tool leave the index without entering Damai Trash.
- Saves preserve the file's byte order mark, line-ending convention and Unix
  permission bits. Per-line mixed endings are reused by line number. Atomic
  replacement changes the inode and may drop extended attributes, ACLs or
  Finder tags. Do not rely on preserving those attributes.

## Concurrency and portability

The companion pins the root directory descriptor and rejects symlinks in
descendant file opens. It checks the observed revision against disk before
changing a file. Writes stage and flush a temporary file. Darwin's
`renameatx_np` publishes with `RENAME_EXCL` for new paths and `RENAME_SWAP`
for edits. The latter lets Damai check the displaced bytes before discarding
them. Uncertain swaps can leave a hidden `.damai-<uuid>.tmp` in the root.
Inspect that file and the current note before removing anything.

These operations require macOS and a filesystem that supports exclusive
renames and swaps. Each save or move operates on one file. A batch import can
partly succeed. No filesystem protocol can force an uncooperative external
writer to stop writing through a previously opened descriptor. Let writers
finish before large external operations such as switching Git branches.

The helper [folder.ts](scripts/folder.ts) accepts same-origin requests with
`X-Damai: 1` and the launch key in `X-Damai-Access`. Discover `GET /api/folder` first, then send the returned
`X-Damai-Folder` (id) and `X-Damai-Epoch` (per-process epoch) on all other
requests. HTTP 409 signals stale state, a changed mount, an occupied path
or a refused atomic operation. Refresh and reconcile before retrying. Reopen
the app after a new epoch.

- `GET /api/folder/changes?after=N` returns the current rows changed after N.
  Start with zero. A reset replaces the whole view, including when the client
  lags by more than 2,048 events. A missing file has `revision: "missing"`
  in incremental results. The optional `folders` array lists all empty leaf
  directories, including those with only ignored files. It replaces the previous
  list on a reset or when the list changes, even if no files changed. Parent
  directories are implicit in paths. Add `&rescan=1` to re-read unchanged bytes.
- `POST /api/folder/commit` accepts `{entry, revision}`. Supply null to create
  and the preceding revision for an edit, rename, trash or restore. Separate
  moves from text edits. Use the revision on the returned entry for the next
  write. File IDs follow live inode moves where possible. IDs for existing
  notes are derived from paths at startup, so a rename or creation can change
  the ID after restarting. A revision also covers file identity and contents.
- `PUT /api/folder/blob/<sha256>` checks the digest and stages an attachment
  in memory before creation. `GET` verifies the file again before delivery.
  Uncommitted uploads disappear on restart.

## Verification

Use synthetic folders only. From the Workbench root run the real Bun service
tests, replay a seeded two-reader filesystem schedule, or benchmark the store.

```sh
bun run heavy bun run test:damai tests/folder-service.test.ts
DAMAI_FOLDER_SEED=17 bun apps/damai/tests/folder-service-fixture.ts dst
DAMAI_FOLDER_CASES=256 bun apps/damai/tests/folder-service-fixture.ts dst
bun apps/damai/scripts/folder-bench.ts 2500
```

The benchmark creates about 1 KiB per note. It reports the first scan,
serialization, byte verification, idle poll, synchronous save and incremental
read separately. It measures the store in process, excluding browser and HTTP
time. A paired run on an M1 Pro with Bun 1.3.5 produced the following medians.
Each scan had six samples and each poll had 150. These timings vary with
filesystem caching and concurrent load.

| Store operation       |  Before |   After |
| --------------------- | ------: | ------: |
| First scan            |  153 ms |  112 ms |
| Verify all bytes      |  138 ms |   91 ms |
| Pull one changed file |   41 µs |   11 µs |
| Save one file         | 0.67 ms | 0.67 ms |

The optimized scan uses the file descriptor's metadata instead of an extra
stat before each read. Unchanged verified rows skip text decoding. Polls
use a bounded in-memory ring of changed IDs instead of scanning all rows.
