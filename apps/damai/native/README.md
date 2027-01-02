# Damai native companions

Mac and Android package the web build from [Damai](../) with a local
IndexedDB. iPhone and iPad use UIKit and TextKit for Notes and Journal.
Opening a folder imports a copy. The app never writes
back to the original tree or retains a bookmark for unattended access.

## Build locally

Run from the Workbench root. Use the repository’s pinned Node and Bun. Build the
web app first, including `dist/index.html` and `dist/icon.svg`. Native packaging
uses Python 3 and Bun. Mac and Android packaging and the Mac preview share checks
for unexpected files, links and altered PDF resources. Keep workspace
dependencies installed so the packager can verify the PDF.js files.
Android requires `rsvg-convert` from librsvg. Apple builds require
Xcode 26 or later for the layered icon. Xcode resolves the pinned Loro Swift
package for the native workspace. A new iOS install starts with an empty vault.
For fixture checks only, set `DAMAI_FIXTURES=1` for a Debug build on a fresh
simulator. Release packaging excludes Fieldwork even when that flag is set.

The four icon layers live in `native/apple/AppIcon.icon`. Edit those SVG paths
first, then run `bun apps/damai/scripts/render-icons.ts` at the repository root
with librsvg installed. The Android themed silhouette is in
`native/android/res/drawable/damai_mono.xml`.

```sh
bun run heavy bun run build:damai
out="$(mktemp -d "${TMPDIR:-/tmp}/damai-build.XXXXXX")"
bun run heavy sh apps/damai/native/build.sh macos "$out"
bun run heavy sh apps/damai/native/build.sh ios "$out"
bun run heavy sh apps/damai/native/build.sh android "$out"
```

| Target            | Requirements                                                                                       | Result                                 |
| ----------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------- |
| macOS 14+         | Full Xcode with its macOS SDK                                                                      | Ad hoc signed Mac app for this machine |
| iOS or iPadOS 17+ | Xcode with an iOS Simulator runtime                                                                | Ad hoc signed Simulator app            |
| Android 11+       | JDK 17+, Android SDK Platform 36, Build Tools 36.0.0, zip and an up-to-date Android System WebView | Locally signed debug APK               |

The Apple targets share [Damai.xcodeproj](apple/Damai.xcodeproj). For a physical
iPhone or iPad, open that project and set your own signing team and bundle ID.
The script prints the bundle path. Use an explicit simulator identifier when
installing a test build.

The Android script expects `JAVA_HOME` and `ANDROID_HOME`. It calls the SDK tools
directly and never downloads dependencies or installs the APK. It writes
`android/Damai-debug.apk` and a local debug key under the chosen output folder.
Reuse that folder for Android upgrades. A different signing key prevents an
in-place upgrade. Export your notes before uninstalling or clearing app data.
Debug builds and keys are for local evaluation only.

## Storage and networking

| Platform | Local origin                            |
| -------- | --------------------------------------- |
| macOS    | `http://127.0.0.1:48637`                |
| iOS      | Application Support/NativeNotes         |
| Android  | `https://appassets.androidplatform.net` |

macOS uses a loopback listener for the bundled files. It never serves picked
documents. A port collision fails startup so the app cannot silently switch
to a new database. Android intercepts the local origin in the WebView. Both
origins support module workers, WebAssembly and browser storage. Keep the
platform origin and app identity stable across upgrades.

Mac and Android web content is local by default. Set `DAMAI_HUB_ORIGIN` to allow requests
to a Notes hub. Android and Mac builds use the separate
`DAMAI_JOURNAL_ORIGIN` setting for Journal. Supply a public HTTPS origin
without a path, query, credentials or fragment. Mac also accepts a loopback
HTTP origin for development.

```sh
DAMAI_HUB_ORIGIN=https://notes.example.com \
DAMAI_JOURNAL_ORIGIN=https://journal.example.com \
bun run heavy sh apps/damai/native/build.sh android "$out"
```

The configured origins are visible in the bundle. Pair each service
separately. A Mac or Android window can resume a successful pairing on
reload using its session storage. A configured origin alone does not pair
a fresh installation. The Android origin is shared by other WebView apps and is
insufficient to authenticate a client. Only hub-enabled Android builds
include the internet permission. Top-level navigation, scripts, frames
and images from a hub remain blocked.

## Journal

On iPhone, tap the message bubble in Notes to open Journal. Go back with
the arrow or swipe from the left edge. The note stays open underneath.
Tap a date in the timeline to jump to a day, or choose **Search** from
the Journal title menu. Filter by photos, voice, documents or locations.
Selecting a result moves to the entry in its original context.

Swipe left on a message and release after the feedback to reply, or
choose **Reply** from its menu. Drag horizontally on a waveform to seek.
Vertical and diagonal drags scroll the conversation.
Tap the quoted text in a sent reply to find the original entry.

Tap the paperclip for the photo grid, camera, location or a document.
Browse opens the system picker without giving Damai library access. Show
Recents requests access for local thumbnails. Limited access works. Selecting
a photo can download its full-size version from iCloud. Up to 12 photos
are copied in selection order. Tap a thumbnail to preview it, tap its
top-right corner to select it, or drag across photos to select several.
Use the microphone beside an empty message field to record a voice
message. Once you start typing, Send takes its place.

The optional [TinyASR build](tinyasr/README.md) shows live English captions
as you record. Words can change as you speak. These on-device previews
are discarded when you stop or cancel. If recognition falls behind, the
audio continues recording. Stop to listen before sending.

The TinyASR build transcribes saved voice messages automatically on this
device. New sends and visible clips go first. While Journal is open it
works through older recordings one at a time. A chevron appears
only when there are words to show. Tap to expand or fold, or long-press
the message to copy the transcript. Automatic results are searchable on
this device. They stay out of synced edits and Journal exports. Existing
transcripts saved as revisions still travel with their messages.

A selected Apple Maps place supplies its name. Otherwise iOS can look up
a suggested name or address after you confirm the pin. This sends the
confirmed coordinates to Apple's geocoder when connected. You can type
a name or send the pin without waiting for a result. **Use Pin** also
requests an Apple Maps snapshot. Reading, scrolling or reopening Journal
only reuses previews in memory, even for pins sent on this device. Tap
**Preview with Apple Maps** to load a missing map or retry a failed
request. Saved text and coordinates remain available offline.

For a web link in a text message, choose **Add preview**, then select
the site. The app uses Apple's Link Presentation framework. The site
can redirect or request images from other hosts. Opening an existing
conversation only reads the local preview cache. A long press on the
message lets you hide, change or show its preview. The selection and
cached images stay on the device and are excluded from Journal sync
and file exports. Pasting, editing or restoring a draft only scans for
links and reads the local cache. A preview you explicitly requested can
finish loading after you send the message. Long-press the draft text for
**Add Preview…** if you dismissed the offer before sending.

Links open in Safari's in-app sheet. Its Reader option depends on the
page and the OS. Pull up on the grabber to expand the sheet.

The native iPhone and iPad timeline and TextKit document editor are separate
from the Notes vault. The Journal database lives in Application Support.
Its opt-in native sync client can reach a user-selected HTTPS endpoint.
Allow `https://journal.damai.invalid` as its client origin at the Journal
hub. The native client doesn't use the web content's hub settings.
Journal sync resumes in the foreground until you disconnect or quit the
app. Native Notes runs one exchange when you ask. It remembers the hub
address and identity but requires the key again after closing Sync Notes.

### Private test library

For a simulator gesture check, launch with `-JournalDemo -JournalHistory`
and open Journal in Notes. This adds six weeks of synthetic entries to a
temporary store. Drag vertically from the waveform, play button and document
preview. The timeline should scroll without seeking, playing or opening a
document. Drag horizontally to seek, then flick back several weeks and tap
the down arrow. Only the outgoing and latest screens should move through
the viewport. With Reduce Motion enabled, the jump is immediate.

For a device test, stage a Journal backup in the app container at
`tmp/JournalSample.tar` before opening Journal. The first visit imports
it into a separate, backup-excluded database. The Journal title menu
can switch between **Sample Journal** and **My Journal**. Changes in
the sample remain there across launches and never enter the sync queue.
A second import will not replace existing entries. Never include real
entries, raw attachments or a staged backup in the application bundle.

On Mac and Android, Journal runs from the bundled web app. File pickers
and saves use the platform bridge. Large exports need free space for a
temporary copy as well as the final file. Pick a new file on Android.
See [Journal](../JOURNAL.md) for storage, backup, restore and pairing.

## Writing on iPhone and iPad

The same native view handles reading, typing, undo and selection. Swipe
right for Files, left for note details, or pull down at the top for Quick
Open. The menu includes Find, Settings, Import, Export and Version history.
The history ruler previews a disposable Loro checkout. Closing returns to
the original editor. Only unmodified Fieldwork examples show fictional
history. Choose the vault name in Files to create an empty personal vault.

The first upgrade reads the previous app’s local storage and IndexedDB
at `http://127.0.0.1:48638` using a temporary WebKit instance with no
visible UI. It loads a blank document offline and copies each profile,
including the original objects and metadata, into a staging directory.
A successful rename publishes the new store. If it fails, retry with the
same app identity. The original IndexedDB is left in place. An older
build sees that database as it was at upgrade time. Export new or changed
files before downgrading.

Native Notes saves on the device first. It keeps the portable entry format,
attachments by digest and Loro snapshots. Old hub bindings, upload queues
and legacy restore points remain in the migration copy. Opening an upgraded
vault never contacts the previous hub. To exchange a personal vault with
a trusted hub, use **More → Sync Notes…** and follow
[Pair native Notes](../HUB.md#pair-native-notes). Each sync is explicit.
The device keeps the hub identity and progress between sessions. The
pairing key lasts only while the sheet stays open. A partial transfer can
apply some changes. Run sync again to continue.

When reopening a text-only page, the editor can show the committed note
before scanning the rest of its profile. Editing starts once the loaded
vault confirms that page. Image references need the file index first.
Raster images reserve space based on their dimensions. The editor asks
for thumbnails as their text comes into view. The file list and image
references use a lightweight path index before backlinks finish loading. An optional, checksummed `outline.cache` in the
profile stores derived headings, links, tags and counts. A missing or
damaged cache triggers a fresh parse. The in-memory search index checks
candidates against the source and pages excerpts 24 at a time. Note bodies
and Loro snapshots remain authoritative.

With live preview enabled, iOS uses TextKit paragraphs and a horizontal
scroll view to display Markdown pipe tables in Notes, Journal documents
and history. Tap a cell to edit its Markdown, then move the caret out of
the table to see the preview again. Tap a link to follow it. Table sizing
follows the web editor in `packages/markdown-editor/tables.ts`. Only the
Markdown is saved. Tables inside code fences and tables over 64 columns,
4,096 cells or 65,536 UTF-16 units stay in source form.

Closed `mermaid` and `pele` fences render offline. Tap a diagram to zoom,
then use the code button to edit its source. With the keyboard already
open, tap a diagram to edit it directly. Move the caret outside the block
to redraw it. Search exposes the matching source. History stays read-only.

The build copies Damai’s pinned Pele bundle and license. A background
queue runs Pele in JavaScriptCore with links and images disabled. Native
Core Graphics and Core Text draw its geometry and labels. Only derived
images are cached in memory. The renderer accepts a subset of SVG and
CSS colors. Unsupported graphics, invalid syntax and oversized diagrams
stay editable as text. Limits include 20,000 UTF-16 units of diagram
source, 500 edges and a 4-megapixel drawing budget.

For math, enclose inline TeX in `$…$` or `\(…\)`. Put display equations
on their own lines using `$$…$$` or `\[…\]`. Tap inline math to edit.
Tap a display equation to zoom or open its source. With the keyboard
open, tapping either form edits it directly. Moving the caret outside
restores the preview. Only the original Markdown goes into history and sync.

The native build stages the web editor’s pinned KaTeX, font metrics,
TTFs and license. JavaScriptCore runs KaTeX in the background without
a browser. `MathLayout.js` reads KaTeX’s internal HTML tree to position
glyphs and rules for Core Text and Core Graphics. Check the native math
fixtures when updating KaTeX. The adapter supports common fractions,
radicals, scripts, large operators and matrices. Unrecognized layouts,
custom colors, tags, unsafe commands and invalid expressions stay as
source. Inline previews use the editor’s 4,096 UTF-16 unit paragraph
limit. Display blocks are limited to 16,384 units and 160 line breaks.

Journal pairing is independent. A crash can lose typing since the most
recent local checkpoint. Renaming a file does not rewrite Markdown links.

On an external keyboard use Command-B for Files, Shift-Command-B for
note details, Command-P for Quick Open and Command-O for importing files.
Shift-Command-O imports a folder. Shift-Command-E exports the active note.

## Native controls

The Mac menu and Android system shortcut
reference expose the same actions. Use Command on Apple platforms or Ctrl
on Android. P opens a note, K opens commands, Shift-F searches, O selects
files, Shift-O selects a folder, Shift-E exports, and backslash splits to
the right. Shift-backslash splits below. The Mac also supports page zoom
and full screen. System Back on Android lets the web workspace dismiss an
overlay first through a cancelable `damai:back` event.

The bridge starts before the application module. Only a user-initiated picker
can select documents. Use `pickFolderBatches()` and `pickFileBatches()` for
imports. Each yields arrays of File objects with a relative path for folder
selections. Collection helpers `pickFolder()` and `pickFiles()` retain the
whole result in memory. Folder imports skip dot-prefixed entries and the
directories `node_modules` and `__pycache__`. Notes in `build`, `dist`, `target`
and `vendor` keep their relative paths. Apple also skips hidden files and
filesystem symlinks. Android sees only opaque document IDs returned by the
chosen provider.

Each read transfers up to 192 KiB. Batches finish at 128 files or after
crossing 2 MiB, always at a file boundary. The native readers mirror the
[web limits](../src/vault/transfer.ts) of 8 MiB per text note and 128 MiB
per attachment. Files over the limit report their size and reject reads so
the importer can report the item and continue. A single large file and
the web importer’s own working data still need space in memory.

`saveBlob(blob, filename)` stages a temporary copy, opens the native save
dialog and returns false on cancellation. Exports need enough local disk
space for that copy. The app releases access to selected files and removes
its temporary export when the operation ends.

## Verify

```sh
node --test apps/damai/native/tests/bridge.test.mjs apps/damai/native/tests/JournalCapture.test.mjs
python3 -B apps/damai/native/tests/test_prepare.py
bun run heavy sh apps/damai/native/build.sh test-macos "$out"
# After the ios build above, using the same output directory
bun run heavy sh apps/damai/native/tests/notes.sh "$out"
# After the Android build above, with Playwright Chromium installed
bun run heavy node apps/damai/native/tests/app.mjs "$out/android/Damai-debug.apk"
```

The Apple tests run the [writing queue](tests/WritingEditsTests.swift)
against 16,384 generated replacements and compare exact UTF-16 sequences.
See [collaboration tests](../HUB.md#replay-a-collaboration-failure) for
the live buffer, concurrent edits, interrupted saves and retries.

### iOS upgrade and history check

Use a disposable simulator with the same test bundle ID for both builds.
Keep it disconnected from personal services. Open Fieldwork on the old
build, add a note and an image, and quit. Install the native build over it.

1. Check the old text, image, lightbox and active vault. Open both drawers
   with swipes and close each from the middle of the document.
2. In **The shape of silence**, open Version history. Drag from stop 12 to
   stop 1, reverse direction and repeat while changing orientation. The
   earliest title is **Pool 3, falling tide**. The dial, time and preview
   should agree after every release.
3. In Quick Open, choose **Weather log**. Make a short edit and inspect
   its real history. Close on the earlier version and quit. Relaunch and
   verify the latest text is still visible. Open Journal and return.
4. Test interactive frame pacing on a high-refresh iPhone. Simulator
   recordings establish behavior and cannot certify 120 Hz.

The Mac test runs an isolated WKWebView on port 48639 twice, with synthetic
picker results. It checks process-to-process IndexedDB persistence, native
command delivery, module-worker Wasm streaming, exclusions, relative paths,
oversized and empty files, cancellation and byte-for-byte export. It writes
a snapshot to the test output. The JavaScript tests exercise an Android-style
MessagePort and the Python tests cover packaging and origin validation.
The APK contract test serves the signed package’s web assets directly to
Chromium, supplies synthetic picker responses over a MessagePort and checks
that all 135 imported notes, including `build/Ideas.md`, survive a ZIP export
and reload. It also checks Android Back dismisses the command palette. It
does not run Android itself.

### Android picker and restart check

This check used an isolated Android 16 (API 36) ARM64 emulator, System WebView
133 and the offline debug APK. Set `ANDROID_SERIAL` to the test emulator’s
serial and use a fresh Downloads folder and a new empty vault.

```sh
: "${ANDROID_SERIAL:?Choose the isolated test emulator}"
printf '# Damai emulator\n\nLocally selected note. 雨\n\n- [ ] Check the export\n' > "$out/Damai-Check.md"
adb -s "$ANDROID_SERIAL" install -r "$out/android/Damai-debug.apk"
adb -s "$ANDROID_SERIAL" push "$out/Damai-Check.md" /sdcard/Download/
adb -s "$ANDROID_SERIAL" shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/Damai-Check.md
adb -s "$ANDROID_SERIAL" shell am start -W -n app.zsheng.damai/.DamaiActivity
```

1. Check the empty vault and create a note. Press Ctrl+K, then Android Back to close the palette.
2. Press Ctrl+O and select `Damai-Check.md` in Files. Verify the Unicode text.
3. Run `adb -s "$ANDROID_SERIAL" shell am force-stop app.zsheng.damai`, then repeat the launch command above. The imported note should reopen.
4. Press Ctrl+Shift+E and save `Damai-Check.zip` in Downloads. Compare the exported bytes.

```sh
adb -s "$ANDROID_SERIAL" exec-out cat /sdcard/Download/Damai-Check.zip > "$out/Damai-Check.zip"
unzip -p "$out/Damai-Check.zip" Damai-Check.md | cmp "$out/Damai-Check.md" -
```

### Release checks

Before releasing, verify native dialogs, keyboard opening and dismissal,
rotation, hardware shortcuts, IME composition, dark mode, process restart
and export cancellation on each target device. Confirm offline reading
after a restart with a synthetic vault and inspect the resulting ZIP.

### Check native tables, diagrams and math

Set `SIM` to the UDID of a booted iPhone simulator. From the repository
root, run `bun run heavy sh apps/damai/native/tests/note-tables.sh`.
An isolated app checks preview, link and cell hit testing, search,
resizing, editing, undo and history with synthetic Markdown. It exercises
the bundled diagram and equation renderers, themes and edits in long notes. The Apple
suite also checks parsing, column sizing and incremental invalidation.

### Reproduce Journal scrolling and voice playback

Set `SIM` to the UDID of a booted iPhone simulator, then run from the repository root.
Use the same device size, language, type size and runtime across comparisons.
Run one performance test at a time.

```sh
xcrun simctl list devices booted
bun run heavy sh apps/damai/native/tests/journal-benchmark.sh
```

The script builds an isolated Release app with a temporary SQLite database,
no hub, and two synthetic 620-message fixtures. The repeating heights exercise
the case where a page swap changes the visible indices but leaves the total
height unchanged. Each run checks 19 page changes in both directions, including
a reversal, and fails if a normal page changes the physical scroll offset,
loses the reading anchor or recreates visible cells. During a flick UIKit can
resume the old trajectory on the next frame even when the anchor looked right
at commit time. The test also moves the leading spacer near its limit and
checks that recentering at rest preserves the visible message and its position.
A separate pin check replaces map requests with a counter. It verifies that
only a tap starts a request, including after a failed preview and a redraw.

Avoid accessibility queries while timing the list. They can cause
UIKit to instantiate offscreen cells.

Compare the distribution of the 384 `scroll_step` times in milliseconds for
each fixture, then compare new text view counts. Each step includes layout and
a Core Animation flush. The muted voice test exercises the real playback
button, cancelled presses, immediate stops, pause, resume and simulated audio
interruptions. It times release to the app's playback state and first progress
update. Measure actual frame presentation and audible onset separately on a
phone.

### Measure interaction latency

Record the Damai process on a ProMotion phone using Instruments with
Animation Hitches and Points of Interest. Compare opening and closing each
drawer, reversing the history ruler at both edges without lifting, scrolling
a media-rich Journal and making a recording. Check frame presentation
intervals and hitch time during each marked gesture. Keep device, refresh
rate, thermal state and power mode consistent. Verify the timestamp and
preview change together on release.

A Debug build launched with `DAMAI_TRACE_FRAMES=1` also logs aggregate
display-link callback intervals at the end of each interaction. The probe
includes no text, file names or audio. Callback intervals alone cannot
establish displayed frame rates. Leave the probe off for the device baseline.
