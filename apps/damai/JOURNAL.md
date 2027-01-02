# Journal

Journal is a private timeline on this installation. On desktop, choose
**Journal** above the file tree. Open the page title to filter entries.
Select a file to open it or use **Back to Notes** to return to the note
you left open. On a phone, switch between **Notes** and **Journal**.

Switching vaults doesn't change the timeline. A vault ZIP, the Notes hub
and its agent API leave Journal out.

## Capture and revisit

- Send a short message, or attach photos, a voice recording or a place.
  A caption travels with its attachment. Photos keep the original file
  the picker supplies, plus a smaller preview. The original may include
  sensitive metadata even when the preview doesn't show it.
- Choose **Document** for a longer piece. On desktop, start with a title
  or write Markdown directly. A new document joins the timeline when you
  pause or leave the editor. Opening a blank page creates nothing. Further
  edits keep the original position and save a version after a longer pause
  or on leaving. Use **Save** to confirm a recovered draft or resolve
  conflicting versions. **Documents** lists these pieces separately. Search
  also looks inside the saved text.
- Use the date picker to revisit a day. On iPhone, tap a date while
  scrolling. Each entry remembers the local offset at capture so crossing
  a time zone doesn't move it to a different day.
- In an iPhone text message, use **Add preview** to load a website's
  title and image. Only choose links you want to share with the site.
  A long press on the message offers **Hide Preview** or **Show Preview**.
  This choice stays on this device. The saved link text travels with
  the message even if you hide the preview.
- Choose **Reply** from an entry's menu. On iPhone, you can also swipe
  left on a message. The quote keeps the wording you saw, even if you
  edit the original later. Tap the quote in a sent reply to return to the
  original entry. Cancelling a reply keeps the text you were writing.
- Edit an entry to save another version. Open its history to see earlier
  wording and concurrent edits. A draft belongs to its device. Wait for a
  successful send before expecting to see it on another device.

Use the same browser profile and URL on return. On iPhone and iPad the
native app stores Journal separately from Safari, an installed web app and the
Notes web view. If two copies look different, check which one you're using
before adding more entries.

## Browse Journal files

On the web and in the Mac and Android apps, open the Journal title menu and
choose **Files**. These folders are views of the current entries on this
device. No directory is created on disk.

- **Documents** opens the same editor and revision history as the timeline.
  A rename keeps the message ID. Downloaded Markdown names include that ID
  so two entries with the same title stay distinct.
- **Daily** shows read-only Markdown grouped by the local day of capture.
  A day includes messages, captions, places and relative links to documents
  and original media. Downloading one day saves just that Markdown file.
- **Attachments** lets you save individual original photos and recordings.
  Shared content can appear once. Previews and unsent drafts stay out.

Filter by name or path. Use Journal search to look inside entries. A download
is a private, unencrypted copy of the selected file. Treat daily files as
sensitive, especially when entries include location coordinates. Use
**Sync & backup** to preserve history and replies. The native iPhone and
iPad timeline continues to use its own SQLite store.

## Back up before changing devices

Open the title menu in Journal and choose **Sync & backup**.
Choose **Back up to file** and wait for the save to finish. In a browser, check
the download actually completed. Keep the resulting `.tar` private. It is
**unencrypted** and includes earlier versions, location coordinates, audio
and original attachments. It excludes unsent drafts, pairing keys, local
preferences and vault contents. Export verifies the files it reads. Finish
downloading missing history or attachments before trying again.

To verify a copy, use an empty, unpaired Journal in a fresh profile or on a
second device. Even a saved draft can block restore. Choose **Restore from
file**, review the date and counts, then confirm. Restore rechecks the data
before committing. Open an older entry, a document, its earlier wording and
a photo before retiring the original installation. Keep the original and
a separate backup until you've verified the new copy. Clearing app or site
data can erase the only copy of a local journal.

A restore never inherits a hub connection. Pair deliberately if you want
it to upload the restored history. Restore is for an empty destination.
There is no in-place merge of backup files.

## What gets saved

| Surface                  | Local store                                                                    |
| ------------------------ | ------------------------------------------------------------------------------ |
| iPhone and iPad app      | SQLite at `Application Support/Journal/entries.sqlite`, including object bytes |
| Web, Android and Mac app | IndexedDB `damai.personal.journal.1` for the current app origin                |
| Optional Journal hub     | `journal.sqlite`, its SQLite sidecars and `objects/` under the hub home        |

The [record format](src/journal/model.ts) has five kinds. Text entries and
captions allow 32,768 UTF-16 units. A photo entry has up to 12 originals of
32 MiB each and separate previews. Voice entries reference up to 64 MiB
of audio with a duration and waveform. Places carry coordinates, an optional
label and accuracy. Documents point to up to 8 MiB of UTF-8 Markdown. Files
are addressed by SHA-256. Revisions that refer to the same file can reuse it.

Each send writes an immutable revision, its visible entry, referenced files
and pending sync work in one local transaction. A revision records a stable
message ID, its own ID, the authoring replica, creation and edit times and the
revision IDs the writer saw. The first revision has clock 1. Each successor
uses one more than the highest clock of its parents. Replicas display the
greatest clock, breaking ties by edit time then revision ID. Concurrent
branches remain in history. Editing a document saves a complete Markdown
version. Live note editing uses Loro through the separate Notes workspace.

A reply stores the original message ID and the exact revision ID. Every
edit to that reply keeps both IDs. Clients resolve the reference locally,
so an entry can arrive before its quoted original. A missing quote becomes
available when that revision arrives. Replies use record version 2. Other
entries keep version 1.

Both clients fetch up to 40 recent entries and load adjacent pages on demand.
On iPhone and iPad, Journal measures the newest messages first. It can stop
after three screens and a boundary row, then fill in earlier messages when
you scroll, resize the window or shorten a long message. Older entries and
originals stay in the local store. The backup reader accepts the [specific tar format](src/journal/archive.ts)
written by Damai, with a manifest of at most 64 MiB, at most 100,000 revisions
and at most 100,000 distinct files. A checksum detects accidental damage.
Only open backups from a source you trust.

## Optional sync

The [Journal hub](scripts/journal-hub.ts) is independent of [Notes sync](HUB.md).
Use a separate owner-only directory outside the checkout and a separate
owner-only key file containing 32–256 random base64url characters. Keep the
key outside the hub directory. To test with a local browser preview at
`http://127.0.0.1:4292`, run from the Workbench root with your private paths.

```sh
bun --no-env-file apps/damai/scripts/journal-hub.ts \
  --home "$HOME/.damai-journal" \
  --token-file "$HOME/.damai-journal-key" \
  --allow-origin http://127.0.0.1:4292 --port 4278
```

Open **Sync & backup**, choose **Connect to a hub** and enter
`http://127.0.0.1:4278` plus the key. The origin must match exactly.
Repeat `--allow-origin` for other trusted clients. The service listens
on loopback. On a phone, loopback points back to the phone. A remote
connection needs an HTTPS endpoint forwarding `/api/journal` and its
subpaths to the local service, with the loopback Host expected by the hub.
Preserve the client Origin and authorization header. See
[native networking](native/README.md#storage-and-networking) for client origins.

The key grants access to the whole journal. The hub can read entries and
files. Web clients use tab session storage for the connection. Browser
session restore may retain it. The native iPhone and iPad connection lasts
for the app process. **Disconnect** ends that session and leaves local data
and the last verified hub identity intact. It doesn't clear keys on other
devices. Back up a stopped hub by copying its whole private directory,
including sidecars and objects. Back up the key separately.

A new client asks for recent changes first and fills earlier pages in the
background. Upload retries use the same revision IDs. Clients verify the hub
identity, log receipts, parent links and file digests. An upload receipt
cannot skip unread edits from another client. If the hub reports a different
identity or regresses behind an observed receipt, keep the local data and
check the original hub before resuming.

### Updating an existing hub

Back up the journal and update every client before enabling replies. Hub
protocol 3 accepts both record versions. Earlier clients stop at discovery
when they reach an updated hub. New clients can still read a protocol 2
hub. If an upload batch contains a reply, it waits locally, attachments
included, until you update the hub. Older messages can keep downloading.

## Legacy captures

The [legacy audit](scripts/journal-audit.ts) reports aggregate results from
a closed, standalone, owner-only copy of the old capture database. It does
not import entries or change the source. Use a consistent SQLite snapshot
with no outstanding WAL and a maximum size of 256 MiB.

```sh
bun --no-env-file apps/damai/scripts/journal-audit.ts --snapshot /absolute/private/copy.sqlite
```
