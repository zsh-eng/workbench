# Persistent gallery prototype: implementation and test handover

Updated 13 September 2026. This is the implementation record for the
[practical photo-browser guide](practical-photo-browser-guide.md).

The app now browses and downloads through one PTP session. It does not start
the camera connection when the app opens. The new workflow has passed offline
tests. **It has not yet been tested with the X-T30 III.** Earlier successful
camera tests used the batch commands, not this persistent command channel.

## 1. Try the UI without the camera

From the repository root:

```sh
bash scripts/build-gallery-app.sh
open -n build/FujiGallery.app --args --demo
```

Select **Start Simulation**. Scroll down, select two loaded frames, then select
**Simulate Download**. The demo has 240 generated frames. It uses the same
event decoder, request queue, and UI as the camera path. It does not start a
radio, read pairing credentials, or write an original to Downloads. Its cache
is separate: `~/Library/Application Support/FujiGalleryPrototype-Demo`.

The demo is a UI check, not a test of BLE, Wi-Fi, PTP packets, or camera speed.
Its transfer timings are artificial. The offline C fixture provides a separate
test of the actual session worker and local file operations.

## 2. What changed

| Area | Current behavior |
| --- | --- |
| Connection | One helper owns BLE setup and one PTP child. The app sends commands to that child through the helper's standard input. |
| State | Separate messages for TCP connect, PTP initialization, session open, camera-access wait, gallery setup, and object-list read. |
| Object list | The persistent path reads D621 and validates its count and actual handles. It does not invent handles `1…N`. |
| Empty card | An empty, valid handle list produces **Card Empty**. A missing or malformed list produces an error. |
| Preview loading | One request at a time. Load visible items, then a small nearby window. A download takes priority after the current request ends. |
| Scrolling | SwiftUI creates grid views lazily. Their appearance events guide the camera queue. These events are an estimate of visibility. |
| Cache | Each connection gets a new directory. Publish the metadata manifest atomically as previews arrive. Existing generation files are not overwritten. |
| Selection | Local IDs are separate from camera handles. Clear selections on disconnect or reconnect. Only verified, known-size JPEG entries are selectable. |
| Download | Re-read metadata before transfer and inside the download helper. Reject a changed identity. Verify the byte count before publishing the final filename. |
| Progress | Ease the bar toward confirmed progress over 0.45 seconds. Fade new thumbnails over 0.3 seconds. Respect Reduce Motion. |
| Disconnect | An idle session can close normally. Cancellation during an operation terminates the owned worker; the helper reaps it. No automatic command replay. |

The cache is an offline view, not proof that an old handle still names the same
photo. The app keeps the old grid during connection setup. When D621 succeeds,
it replaces the live grid with placeholders for that session. It does not yet
reconcile old and new thumbnails across sessions.

The grid preserves the camera's returned order. It does **not** label this order
as newest-first. Date sorting and filtered pagination need a separate change.

## 3. The important ownership boundary

```text
SwiftUI
   | user intent + visible items
   v
GalleryController ─── incremental local cache + session log
   |
   | one command with one request ID
   v
fuji-bt-probe session
   | owns BLE and Wi-Fi setup; retains the BLE process
   | forwards stdin, stdout, stderr
   v
libfuji-cli --session
   | owns one PTP runtime and the camera's actual handle list
   | runs one operation at a time
   v
Camera
```

Example: the current request is thumbnail 42. The user selects two loaded
photos and scrolls. Finish thumbnail 42. Download the two selected photos.
Then choose thumbnails from the new visible region. Do not keep a long queue
of requests for the old scroll position.

The queue uses at most 96 nearby candidates in addition to any visible items.
With no visibility information, it starts with the first 24 handles. This
bounds speculative work; it does not bound the number of photos that the user
can browse over a whole session. The complete handle array is still read once.

Every connection has a UUID. Callbacks from a previous helper cannot update
the next connection. Commands have increasing request IDs. A completion must
match the active request. Only one PTP operation can be active.

## 4. File safety and the limits of identity checks

For each selected JPEG, compare filename, capture time, format, size, width,
and height with the metadata observed during preview loading. Check again
after the full-size transfer setting is applied. A mismatch stops the session
and requires a new selection.

This is a conservative check, not a unique SD-card identifier. Two different
files with identical metadata can still match. Do not claim complete card-swap
detection, content-hash verification, or durable camera object IDs.

```text
Receive chunks
   |
   v
.fuji-XXXXXX.partial
   | exact offsets, lengths, total count
   | flush + fsync + close all succeed
   v
Create final filename without overwriting an existing file
   |
   v
Report saved → complete request → show 100%
```

If `DSCF0123.JPG` exists, try `1-DSCF0123.JPG`, then the next free prefix.
The temporary file and the final file are in Downloads. Publication uses a
non-overwriting hard link, then removes the temporary name. A publication
error leaves the partial file for inspection. A canceled or failed transfer
never reports that partial as a saved original.

The UI can reach 99% after the last bytes arrive. It shows 100% only after all
selected files are reported saved and their requests complete. The bar moves
smoothly; the byte counter does not invent bytes to make the movement smooth.
Unknown connection work uses a moving segment, not a false percentage.

No camera photo-delete operation was added. Old cache generations and failed
partials are retained. Automatic cache pruning, transfer resume, and disk-space
quotas are not implemented. Review storage use before prolonged use.

## 5. Deadlines and recovery

| Phase | Bound | Result at the bound |
| --- | --- | --- |
| BLE / Wi-Fi helper setup | 90 seconds by default in session mode | Helper exits with an error. |
| PTP setup, including handle read | 45 seconds | CLI logs a fatal event and exits with status 124. |
| Camera-access wait loop | 20 seconds, within PTP setup | Return an access-wait error. |
| One thumbnail request | 30 seconds | CLI hard deadline. |
| One original download | 300 seconds | CLI hard deadline. |
| Idle command wait | 120 seconds | CLI closes; the app must reconnect explicitly. |
| Normal CLI cleanup | 5 seconds | CLI hard deadline. |
| Child termination after helper cancellation | 2 seconds before SIGKILL fallback | Kill only the child owned by this helper, then reap it. |

The CLI's hard deadline closes its sockets through process exit. It does not
promise a graceful camera-side PTP close. The camera may need a new handoff.
The app does not send speculative keepalive operations.

The session workflow does not automatically retry a failed PTP process, even
if the failure happens during TCP connect. This avoids uncertain command
replay, but AP-to-PTP readiness timing still needs a camera test. If that test
shows early TCP refusal, add a bounded retry **before** PTP initialization.
Do not retry the complete session or download as a general fallback.

Disconnecting does not itself restore the Mac's previous Wi-Fi network. No
network restoration code was added. A different active network interface can
remain a separate OS route; this implementation does not configure one.

## 6. Logs and small performance measurements

The production app uses:

```text
~/Library/Application Support/FujiGalleryPrototype/
    gallery-cache/
        gallery.json
        generations/<session UUID>/<handle>.jpg
    session-logs/<session UUID>.log
    probe-logs/...
```

The app log records elapsed time, generation, command IDs, structured replies,
connection-phase lines, and the helper's attempt-log path. It records milestones
for session readiness, first preview, selection saved, and session end. The
helper and CLI retain their existing attempt logs. Logs can contain filenames
and paths. BLE attempt logs can also contain network credentials; do not commit
or share them without review.

For the next camera test, measure:

- Connect click to session-ready, and to first preview.
- Previews fetched before the user scrolls. Compare with the visible count.
- Bytes received per second during a selected-original transfer.
- Cancel click to worker exit.

There are no new camera speed results from this implementation session.

## 7. Offline checks and the next camera test

Run the focused checks without switching on the camera:

```sh
cmake --build build
ctest --test-dir build --output-on-failure
python3 scripts/test-gallery-session.py
bash scripts/test-gallery-app.sh
bash scripts/build-gallery-app.sh
codesign --verify --deep --strict build/FujiGallery.app
```

The tests cover actual-handle decoding; malformed commands; UTF-8 line splits;
one active request; bounded prefetch; download priority; same-session browse
and download; atomic cache publication; view-only offline cache; new connection
IDs; stale-photo rejection; empty cards; cancellation during a transfer; short
and oversized transfers; and preservation of an existing original filename.
The fake camera replaces protocol calls. It cannot validate wire compatibility
or camera timing. The native app was also checked in demo mode for staged
previews, scrolling, selection, transfer progress, and disconnect.

When the camera is available, run only one camera client:

1. Quit the demo first, then open the app normally: `open build/FujiGallery.app`.
   The normal app must not say **Offline Simulation**.
2. Switch the paired X-T30 III on. Select **Connect Camera**.
3. Confirm a D621 handle list and a first preview. Stop on an error and inspect
   the named phase. Do not start another reverse-engineering sweep.
4. Scroll. Check that frames arrive without a second BLE or Wi-Fi setup.
5. Select two loaded JPEGs. Download them. Open both files from Downloads.
   Check dimensions and file sizes against a trusted original.
6. Select another frame and download it without reconnecting.
7. Select **Disconnect / Cancel**. Check that no helper remains active.
8. In a separate, deliberate test, reconnect with an empty card. Test a card
   change only after saving the first run's logs.

For low-level debugging, the new command channel is also available directly:

```sh
# Creates the camera connection. Use new, empty output directories per session.
build/fuji-bt-probe session /private/tmp/fuji-session-previews /private/tmp/fuji-session-originals --timeout 90

# Or, only if this Mac already owns the active camera handoff and Wi-Fi link:
build/libfuji-cli --probe-ip 192.168.0.1 --session /private/tmp/fuji-session-previews /private/tmp/fuji-session-originals
```

Wait for `FUJI_EVENT {"event":"ready",...}`. Suppose its handle list includes
7. Type `thumb 1 7`, wait for its `item` event, then type `download 2 7`. Wait
for `saved` and `done`, then type `quit 3 0`. **7 is an example**, not a handle
to reuse without checking the current reply. Do not run both commands above.
Request IDs must increase; a thumbnail path must not already exist. The app
creates fresh directories and prevents duplicate thumbnail requests for you.

## 8. Deliberately deferred

Cross-session photo reconciliation, SD-card fingerprints, filtered date-window
pagination, date sorting, automatic cache pruning, background iOS transfer,
RAW and movies, automatic Wi-Fi restoration, and measured camera speed tuning.
The persistent path currently rejects malformed/unsupported D621 replies. The
old batch CLI still has its older generated-handle behavior; it is not a safe
fallback for a persistent gallery.

## Suggested code review order

1. [Models and queue](../tools/fuji-gallery-app/GalleryModels.swift): local IDs,
   generations, command ordering, and visibility-based work.
2. [Controller](../tools/fuji-gallery-app/GalleryController.swift): process
   ownership, ordered stream reader, request validation, cache, and progress.
3. [Native session](../lib/gallery_session.c) and
   [handle decoder](../lib/gallery_handles.c): identity checks and file safety.
4. [UI](../tools/fuji-gallery-app/main.swift): lazy cards, smooth bars, image
   decoding away from the UI thread, and Reduce Motion.
5. [App integration tests](../tests/GalleryAppTests.swift) and
   [native tests](../scripts/test-gallery-session.py): the offline evidence.
