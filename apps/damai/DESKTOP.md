# Damai Desktop

Open **Damai Desktop.app**, click **Open folder…** and choose the root of an
Obsidian vault. Use a copy for the first trial. Changes go straight to disk.
To switch folders, use **Settings → Vaults → Open folder…**. Closing the
window or switching folders waits for pending saves. Launching the app again
starts at the folder chooser.

The first target is macOS on a local filesystem supporting atomic rename
and exchange, such as APFS. It uses the system WebKit. No account, server,
browser companion or IndexedDB database is required. The web version still
supports the [browser companion](FOLDER.md).

## Command line

With the app in Applications, add this line to `~/.zshrc` and open a new terminal.

```sh
export PATH="/Applications/Damai Desktop.app/Contents/Resources/bin:$PATH"
```

`damai open ~/Notes` opens a local folder. Run `damai guides` (or `damai docs`)
for [page ordering and a YAML example](GUIDES.md). Both commands work offline
without Bun. The optional [hub commands](HUB.md) require Bun and use a
separate hub database. Point `--home` at the hub directory, never your vault.

## Files and recovery

- The vault is the source of truth. Rust scans Markdown and text files up to
  8 MiB and attachments up to 128 MiB. The search index is rebuilt in memory.
  Hidden paths including `.obsidian`, links and dependency folders are skipped.
  Damai uses `.damai-trash/` inside the vault when you move an item to Trash.
- The editor uses the shared `FolderVault` and a desktop `FolderIO` adapter.
  Requests carry a mount token. Rust keeps the root directory open and
  resolves file operations relative to it. A native watcher flags external
  changes and periodic scans cover missed events.
- Writes check the observed revision and preserve line endings and UTF-8 BOMs.
  Concurrent edits go through the shared three-way merge. When the changes
  cannot be safely combined, look in `Recovered/`. A second Damai Desktop
  process cannot mount the same vault concurrently.
- Unsaved draft text, file identity exceptions and a writer lock live under
  `~/Library/Application Support/app.zsheng.damai.desktop/<vault-id>/`.
  Drafts are plaintext files private to the current user. They are retired on
  save. WebKit keeps local UI preferences. Moving the vault root changes its
  storage key, so finish saving before moving it.

## Build and verify

Use the Workbench Node and Bun versions, Xcode command line tools and rustup.
The Rust toolchain is pinned in `src-tauri`. From the Workbench root run

```sh
bun install --frozen-lockfile
bun run heavy sh apps/damai/src-tauri/package.sh
open 'apps/damai/src-tauri/target/release/bundle/macos/Damai Desktop.app'
```

The script builds the embedded assets first and ad hoc signs a local app.
It does not notarize or distribute it. To start with a specific directory,
pass `--vault "/path/to/vault"` to the built `target/release/damai-desktop`
executable. Rebuild the assets after frontend changes before running Cargo.

```sh
bun run heavy bun run --cwd apps/damai build:desktop
bun run heavy sh -ec 'cd apps/damai/src-tauri && cargo test --locked --features sync'
bun run heavy sh -ec 'cd apps/damai/src-tauri && cargo run --locked --features smoke'
bun run heavy sh -ec 'cd apps/damai/src-tauri && cargo run --locked --features smoke,sync'
```

The smoke builds use disposable folders and ignore command-line paths. They
exercise the actual WebView, block IndexedDB, and test external edits, binary
attachments and quitting immediately after typing. They bypass the system
picker after checking the opening screen.

## Panes and plugins

Press **⌘D** twice to get three equal columns. Adding or removing a pane
redistributes the space along the same axis. **⌘W** closes the focused
pane, or the current tab if only one pane remains. **⌘⌥W** closes just
the tab. In a browser, use **⌥W** to close a pane on macOS.

**⌘,** opens and closes Settings. Under **Plugins**, Properties displays
YAML frontmatter by default. PDF viewer, Formatter and ZIP export start
off. These features run locally and load on demand. For ZIP export,
choose an unused filename. Desktop limits each exported copy to 128 MiB
because it passes through memory on its way to the native save dialog.

## Optional engines

The desktop build checks the emitted chunks for browser storage and
unexpected plugins. Only the PDF viewer and formatter may include Wasm.
Math and diagrams stay in source form. The optional hub's browser assets
and JS Loro runtime ship separately in Resources. The folder editor loads
its own embedded frontend.

The default build excludes Loro. The Rust `sync` feature adds a
`native_sync` command that accepts a base64 Loro snapshot, optional Markdown
and optional peer updates. It returns merged text, the new snapshot and
incremental local updates. The test imports a snapshot from Damai’s JS Loro
version. This is the native document engine only. There is no desktop pairing,
replication transport or history service, and opening a folder never converts
notes to CRDT documents.
