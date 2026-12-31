# Damai native companions

The Mac, iPhone, iPad and Android apps package the web build from [Damai](../).
They share the web app’s Markdown workspace and importer. Each installation
has its own IndexedDB. Opening a folder imports a copy. The app never writes
back to the original tree or retains a bookmark for unattended access.

## Build locally

Run from the Workbench root. Use the repository’s pinned Node and Bun. Build the
web app first, including `dist/index.html` and `dist/icon.svg`. Native packaging
uses Python 3 and Bun. The native builds and Mac preview share the same checks
for unexpected files, links and altered PDF resources. Keep workspace
dependencies installed so the packager can verify the PDF.js files.
Android requires `rsvg-convert` from librsvg. Apple builds require
Xcode 26 or later for the layered icon. Packaging leaves the web build untouched.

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
| iOS      | `http://127.0.0.1:48638`                |
| Android  | `https://appassets.androidplatform.net` |

Apple uses a loopback listener for the bundled files. It never serves picked
documents. A port collision fails startup so the app cannot silently switch
to a new database. Android intercepts the local origin in the WebView. Both
origins support module workers, WebAssembly and browser storage. Keep the
platform origin and app identity stable across upgrades.

Web content is local by default. Set `DAMAI_HUB_ORIGIN` to allow requests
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
separately. The Android origin is shared by other WebView apps and is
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
choose **Reply** from its menu. Dragging the waveform still seeks.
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

Tap the transcript button on a sent voice message to run full recognition
on the saved audio in the same build. Tap again
to cancel a running job or fold a finished transcript. Long-press the
message to copy the transcript. It is a searchable revision of the same
message, with the original audio and caption intact. Sync, if enabled,
includes the transcript. Other builds can display saved transcripts.

A selected Apple Maps place supplies its name. Otherwise iOS can look up
a suggested name or address after you confirm the pin. This sends the
confirmed coordinates to Apple's geocoder when connected. You can type
a name or send the pin without waiting for a result. **Use Pin** also
requests an Apple Maps snapshot. A new pin sent on this device can
refresh its map when visible. Older or imported pins need a tap to
request a map. Saved text and coordinates remain available offline.

For a web link in a text message, choose **Add preview**, then select
the site. The app uses Apple's Link Presentation framework. The site
can redirect or request images from other hosts. Opening an existing
conversation only reads the local preview cache. A long press on the
message lets you hide, change or show its preview. The selection and
cached images stay on the device and are excluded from Journal sync
and file exports. Long-press the draft text for **Add Preview…** if
you dismissed the offer before sending.

Links open in Safari's in-app sheet. Its Reader option depends on the
page and the OS. Pull up on the grabber to expand the sheet.

The native iPhone and iPad timeline and TextKit document editor are separate
from the Notes browser. The Journal database lives in Application Support.
Its opt-in native sync client can reach a user-selected HTTPS endpoint.
Allow `https://journal.damai.invalid` as its client origin at the Journal
hub. The native client doesn't use the web content's hub settings.

### Private test library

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

Tap editable text on iPhone to start native writing at that position. The
iPad retains **Focus writing** in the **…** menu. UIKit handles the keyboard,
composition, undo, selection and caret. Use **…** to switch between live
formatting and Markdown source. Choose **Done** or press Command-Return
to return to the full workspace.

Each confirmed batch is in the local Notes recovery log or a saved checkpoint.
Marked text stays in the input method until committed. The session keeps
its current text stable while changes from another editor are mapped
into the shared buffer. Those changes appear on return. **Done** checks
the complete string and waits for a local checkpoint. Network sync
runs independently.

If the connection to the local workspace is interrupted, **Save paused**
keeps the text on screen. Choose **Retry** or **Copy & Close**. The latter
copies the full text to this device’s clipboard. Paste it into a new note
before copying anything else. A forced quit can lose unconfirmed input.

## Native controls

The Mac menu, iPad hardware keyboard commands and Android system shortcut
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
# After the Android build above, with Playwright Chromium installed
bun run heavy node apps/damai/native/tests/app.mjs "$out/android/Damai-debug.apk"
```

The Apple tests run the [writing queue](tests/WritingEditsTests.swift)
against 16,384 generated replacements and compare exact UTF-16 sequences.
See [collaboration tests](../HUB.md#replay-a-collaboration-failure) for
the live buffer, concurrent edits, interrupted saves and retries.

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
serial and use a fresh Downloads folder and the built-in Fieldwork vault.

```sh
: "${ANDROID_SERIAL:?Choose the isolated test emulator}"
printf '# Damai emulator\n\nLocally selected note. 雨\n\n- [ ] Check the export\n' > "$out/Damai-Check.md"
adb -s "$ANDROID_SERIAL" install -r "$out/android/Damai-debug.apk"
adb -s "$ANDROID_SERIAL" push "$out/Damai-Check.md" /sdcard/Download/
adb -s "$ANDROID_SERIAL" shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/Damai-Check.md
adb -s "$ANDROID_SERIAL" shell am start -W -n app.zsheng.damai/.DamaiActivity
```

1. Check the sample illustration. Press Ctrl+K, then Android Back to close the palette.
2. Press Ctrl+O and select `Damai-Check.md` in Files. Verify the Unicode text.
3. Run `adb -s "$ANDROID_SERIAL" shell am force-stop app.zsheng.damai`, then repeat the launch command above. The imported note should reopen.
4. Press Ctrl+Shift+E and save `Fieldwork.zip` in Downloads. Compare the exported bytes.

```sh
adb -s "$ANDROID_SERIAL" exec-out cat /sdcard/Download/Fieldwork.zip > "$out/Fieldwork.zip"
unzip -p "$out/Fieldwork.zip" Damai-Check.md | cmp "$out/Damai-Check.md" -
```

### Release checks

Before releasing, verify native dialogs, keyboard opening and dismissal,
rotation, hardware shortcuts, IME composition, dark mode, process restart
and export cancellation on each target device. Confirm offline reading
after a restart with a synthetic vault and inspect the resulting ZIP.
