# Damai on your Mac

Double-click **Open Damai.command**. Keep its Terminal window open while you work.
Press Control-C there to stop the preview. Keep the whole folder together,
including its hidden `.damai` directory. The launcher and CLI use Bun (tested
with 1.3.5). They need no Workbench checkout or package installation.

The first visit to [localhost:4292](http://localhost:4292/) opens **Fieldwork**,
a set of fictional notes. Try editing one, then reopen the preview in the same
browser profile. To start fresh, choose **Settings → Vaults → New vault**.
Under **Import**, choose **Folder** to copy files into the selected vault. The
originals stay where they are.

## Journal

Choose **Journal** above the file tree to write a message or attach a photo,
recording or location. Choose **Document** to write a longer Markdown entry
with its own title. Click the Journal title and choose **Documents** to find it
again. Click any file in the tree to return to notes.

Inside a fenced code block use **Option Shift F** to format the code. Open
**Settings → Editor** to change the tab width or turn on Vim. Use **⌘ K** and
choose **Format Markdown note** to format an entire note.

All vaults on this installation share one Journal. It has its own storage.
The vault ZIP and the Notes hub leave it out. To keep a copy, choose
**Sync & backup → Back up to file**. The unencrypted `.tar` includes original
files and earlier versions. It excludes unsent drafts. Keep it private.
Verify the file in an empty, unpaired Journal in a second browser profile
before clearing any data.

## Keep your work

Damai saves notes and attachments in this browser profile on this Mac.
Use the same address and an ordinary browser window each time. A private window,
another browser or a different port has separate storage. The launcher works
without internet. After the first load, Chromium can also reopen the cached app
with the launcher stopped. Other browsers may need the launcher again. When a new
version is ready, finish your edits and close all Damai windows in that browser.
Reopen Damai at the same address. An update waits for the last window to close
so it won’t interrupt typing or a file transfer in another window.

**Settings → Vaults → Export ZIP** saves the current files outside Trash.
On Mac you can also press **⌘⇧E**. Check the archive before clearing site data
or changing machines. To restore files, unzip it into a new folder and import
that folder into an empty vault. ZIP files exclude Trash, edit histories and
settings. Keep independent backups. The preview folder contains the app only.

## Optional local hub

The launcher serves the web app on loopback. It starts no hub. To try the CLI
with a separate test vault, open Terminal in the preview folder and run

```sh
export DAMAI_HOME="$(mktemp -d "$HOME/damai-example.XXXXXX")"
echo "$DAMAI_HOME"
printf '%s\n' '# Postcard' 'Low tide at noon.' | ./damai new Postcard.md --stdin
./damai read Postcard.md
./damai serve --port 4277
```

Open [the hub app](http://127.0.0.1:4277/) and make a **New vault** under
**Settings → Vaults**. Under **Sync and agents**, select **Check connection**.
Compare the hub ID with the one printed in Terminal, then choose **Connect
this vault**. Connecting shares all files in the selected browser vault,
including Trash, with the hub. Only connect a vault you intend to share.

The CLI reads the hub’s local SQLite database. It cannot see the separate
browser store on port 4292. Stop the hub with Control-C. In a new Terminal
session set `DAMAI_HOME` to the same printed directory to resume. The CLI also
accepts `--home DIR` per command. Keep the directory private and outside the
preview and any imports. Its contents are plain text or unencrypted binary data.
Use a trusted Mac. Stop all writers before backing up the whole hub directory.

## Rebuild from Workbench

From the repository root with dependencies installed, use a fresh destination.
The packager reads the existing production build.

```sh
bun run heavy bun run build:damai
bun run heavy bun apps/damai/scripts/package-mac.ts "$HOME/Damai Preview"
bun run heavy node apps/damai/scripts/preview-smoke.ts "$HOME/Damai Preview"
```

The smoke test needs the pinned Node version, Playwright Chromium and a free
port 4292. It uses a disposable profile and hub, then shuts down the server.
Set `DAMAI_NO_OPEN=1` to start the launcher without opening the browser.
The repository’s `apps/damai/HUB.md` covers advanced CLI commands.
Substitute `./damai` for `bun run damai` when using the packaged CLI.
