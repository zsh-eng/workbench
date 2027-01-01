# Keeps · X-T30 III

The iPhone prototype has two data sources. Offline mode shows the most recent
preview index. On a phone, Connect starts a new session with the camera. A Mac
is only needed for development. The phone runs the protocol in process.

## Try it now

From `apps/keeps` with one booted iPhone simulator, run

```sh
bash scripts/run-ios-simulator.sh
```

Use `FUJI_SIMULATOR=<device UUID>` to choose a specific booted simulator.
The script builds and installs Keeps. It copies the Mac gallery's indexed
JPEG previews and metadata to the simulator's cache. Those copies stay on
that simulator until removed or evicted. No photos or pairing files belong in
the Xcode target. If no Mac cache exists, the app opens with an empty sheet.

Tap an image to open the lightbox. Swipe or tap a nearby frame in the filmstrip.
Tap once to hide the controls, double-tap or pinch to zoom and drag to pan.
Zoom back out and pull down to return to the grid.
Use the circle to pick a photo directly, or tap Select to turn whole tiles
into selection buttons. Done keeps your picks. Clear removes all picks.
The grid button remembers your preferred density. Picks, sharing and import
use the numbered tap order. Opening a photo from Picks lets you review that
set without losing your place when you deselect a photo.

## HD in the lightbox

While connected, tap **HD** to change **Auto HD** or choose **Load original**.
By default pausing for 850 ms on a JPEG queues its original. Pinching in
shortens that delay to 160 ms. Swiping away drops queued work. A transfer
already in progress finishes before the next request. Leave Auto HD off
when you want the camera to spend its bandwidth on browsing.

Import can reuse the last complete temporary JPEG after a live metadata
check. Cached HD previews improve viewing across sessions. Offline sharing
still uses the smaller previews. See [camera speed](camera-speed.md).

## Crop and rotate

Open the crop tool at the upper right of the lightbox. Drag the corners or
edge handles to crop. Pinch to scale the photo and drag inside to position it.
Select a ratio to lock the frame, then use the orientation button to swap
width and height. Free unlocks it. The flip and quarter-turn buttons sit
beside the straightening angle. Drag the ruler to level the shot.

Done applies the edit to the gallery for this session. Open the tool again
to adjust it, or choose Reset and Done to remove it. Cancel discards changes
since opening the tool. New sessions start clean. The app never modifies
camera files. Older cached photos can lack orientation data.

* Offline sharing sends small previews, with edited copies rendered in the
  temporary directory. It does not fetch originals.
* Live JPEG import keeps the untouched file in Originals. Edited picks also
  produce a rendered JPEG in Edits from the downloaded image. The share
  sheet receives the edited copy for those picks. Rendered copies do not
  preserve the original EXIF metadata. Verify framing on a physical camera,
  particularly for the X-T30 III's letterboxed preview.

For reproducible visual checks, add `--review-grid`, `--review-picks` or
`--review-frame` to the script. These simulator-only arguments select the
first two previews and show the grid, Picks or the viewer respectively.
A normal launch clears these test selections. Use
`bash scripts/run-ios-simulator.sh --review-setup` to open the guide or
tap the camera in the header while disconnected. Drag the miniature sideways
to rotate it or tap to flip it. Tap each highlighted button to practice,
or use Next and the back arrow. The illustrated LCD follows
[Fujifilm’s shooting-mode instructions](https://app.fujifilm-dsc.com/en/manual/x-t30-iii/connections/usage_smartphone_app/).
Taps only move the guide forward. Repeat the steps on the physical camera
before choosing Find my camera. In Simulator, Preview pairing plays the prompts
on a timer and Browse cached photos opens the gallery. Simulator mode never
pairs or joins Wi-Fi.

The miniature X-T30 III in the header, guide and app icon is pre-rendered.
To change the model, edit
[render.cpp](../tools/camera-icon/render.cpp) and run
`bash scripts/render-camera.sh` for the static artwork and
`bash scripts/render-camera.sh --turntable` for the 96 views used by
the guide. These scripts need Xcode and ImageMagick 7 on a Mac. The app
bundles the results. If the rear layout changes, check the LCD and tap
targets in [CameraModel.swift](../Shared/CameraModel.swift).

Real connection attempts produce [local timing traces](connection-tracing.md)
in Files → On My iPhone → Keeps → Traces. Simulator walkthroughs skip
the radio stack and don't create a live connection trace.

## First physical test

1. Open [the project](../ios/Keeps.xcodeproj) in Xcode. Select an iPhone
   with iOS 18 or later. For an existing install, keep the same signing
   team and bundle ID (`local.libfuji.FrameLink`) to retain local data.
   Set your team in `ios/Signing.local.xcconfig`. A different bundle ID
   installs a separate app with its own storage.
   The default build supports a Personal Team and leaves Wi-Fi selection to
   Settings. If Xcode still lists Hotspot Configuration after pulling changes,
   reopen the project and check that the app target uses Keeps/Keeps.entitlements.
   Free provisioning requires periodic renewal. [Apple account overview](https://developer.apple.com/help/account/basics/about-your-developer-account/)
2. Close other camera clients. From the X-T30 III shooting display, press
   DISP/BACK. Highlight Bluetooth and press MENU/OK. Highlight PAIRING
   and press MENU/OK again. Tap Find my camera in Keeps, or Already in
   pairing to skip the walkthrough. The guide follows the Bluetooth, Wi-Fi and camera
   session callbacks. On later visits Connect starts the saved-camera
   connection directly. Without a saved camera the client targets the first
   matching nearby X-T30 III.
   Check the confirmation number on both devices. The phone has its own bond.
   The name `FrameLink-iOS` must be consistent across Bluetooth and PTP.
3. Wait for **Join camera Wi-Fi**. Tap Copy if you need the password. Open
   **Settings → Wi-Fi**, join the displayed network, return to Keeps
   and tap **I’ve joined**. Allow Local Network access. The manual step has
   a 90-second app timeout. The camera may time out sooner. If it does,
   return to shooting mode and reconnect. Keeps keeps the network
   details in memory only. A copied password expires on the local clipboard
   after 90 seconds. iOS may remember the network. The app stores the paired
   peripheral ID in preferences and the local preview index. Keep the app in front during transfers.
4. Check that previews appear. Scroll beyond the initial window. Select two
   JPEGs and tap Import. Check Files → On My iPhone → Keeps → Originals.
   Compare file sizes and open both. Scroll again and import one more JPEG.
   This checks the return from original mode to browsing. The share sheet
   receives complete local files. There is no automatic Photos library write.
5. Disconnect. Cached picks cannot authorize a future original transfer.
   Switching to the background cancels the live connection. iOS may evict
   previews. Earlier cache directories are not actively pruned. Idle sessions
   time out after two minutes. Use Console with subsystem
   `local.libfuji.FrameLink` for phase timing. Camera speed remains unmeasured.

## Optional automatic join

The default device build excludes the automatic join API and uses an empty
entitlements dictionary. With a team and profile supporting Apple's
[Hotspot Configuration entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.networking.hotspotconfiguration),
pass `-xcconfig ios/AutoJoin.xcconfig` to xcodebuild from `apps/keeps`.
It selects Keeps/AutoJoin.entitlements and FRAME_LINK_AUTO_JOIN together.
The camera network then uses the system approval prompt. Simulator mode
can show the manual step with `bash scripts/run-ios-simulator.sh --review-wifi`.
It uses fictional credentials and does not establish a Bluetooth or Wi-Fi link.

## What changed and why

The September 1 Mac batch logs and the saved gallery index provide the baseline.
The trace ending in 24095 covers 33 previews. The trace ending in 24359 covers
selected originals. Neither is an iPhone trace.

| Evidence | Engineering decision |
| --- | --- |
| 66 GetObjectInfo calls and 33 GetThumb calls | Issue one metadata read immediately before each thumbnail. This reduces the expected command count for 33 previews from 99 to 66, excluding setup. |
| Several TCP failures just before a successful connection | Allow bounded connection attempts before sending the 82-byte initialization. Never restart an import automatically. |
| All 33 index entries report 167,936 bytes. The selected JPEGs transferred 13,443,947 and 12,179,222 bytes | Verify identity before and after D226 changes. Read the actual length in original mode. Check every offset and final byte count. |
| The Mac scheduler slept 60 ms on every request | Coalesce visibility events. Start the next request as soon as the current one completes. For 33 requests, the old delays alone add up to 1.98 seconds. |
| A complete index rewrite followed each preview | Save after the first image, each 32 loaded frames, idle and disconnect. Keep image decoding off the UI thread. |

The SwiftUI grid reads a window of a stable array of camera handles. It keeps three extra rows on either side of the viewport. The pager uses the same handles.
They look up a frame by index when they need it. This keeps the mutable
metadata array out of SwiftUI's retained collections. The work queue shares
that index. While viewing a photo, that page takes priority over the grid.
The filmstrip only draws nearby frames and never queues its own camera work.
The strip and pick stack decode at up to 192 pixels on the long edge. The grid
uses 320, 480 or 640 pixels depending on display scale and tile size. The
viewer requests up to 960 pixels. The shared decoder limits concurrent reads
to three and targets 64 MiB for decoded images. Use a Release build on a
physical phone to evaluate frame pacing. Simulator timing is not representative.

In five local optimized runs of the synthetic 100,000-handle test, median
D621 parsing and validation went from 8.2 ms to 2.7 ms after reserving the
uniqueness set and reading the table in one buffer access. This Mac test
excludes camera response time, rendering and file transfers.

The old two-argument [libpict logger](../CameraWorker/vendor/libpict/src/lib.c) prints parameter
zero twice. The command log's `9053(0,0)` is ambiguous. The [C sender](../CameraWorker/vendor/libfuji/lib/fuji.c)
and [offline SDK model](../scripts/fuji_search.py) support `(0, 30000)`.
The original Mac log shows a D621 request but does not include the response
bytes. The new phone client validates count, length and uniqueness. It uses
the camera's order live and sorts cached frames by capture time offline.

The phone uses [CoreBluetooth and Network](../ios/Keeps/CameraLink.swift),
a [Swift PTP implementation](../Shared/FujiPTP.swift), and the
[shared work queue](../Shared/GalleryModels.swift).
It follows the [existing protocol observations](xapp-protocol.md) and
[initialization research](migration.md#research-archive).
No new firmware is required for the observed operations.

## Offline verification

```sh
bash scripts/test-ios-ptp.sh
xcrun swiftc -parse-as-library -module-cache-path build/swift-module-cache ios/Keeps/Crop.swift tests/CropTests.swift -o build/test-crop
build/test-crop
cmake -S . -B build/gallery
cmake --build build/gallery
ctest --test-dir build/gallery --output-on-failure
FUJI_BUILD_DIR=build/gallery python3 scripts/test-gallery-session.py
FUJI_BUILD_DIR=build/gallery bash scripts/test-gallery-app.sh
FUJI_BUILD_DIR=build/gallery bash scripts/build-gallery-app.sh
```

Run the [UI walkthrough](../ios/KeepsUITests.swift) with Product → Test
in Xcode on the same seeded iPhone 17 simulator with at least 70 cached
previews and a three-column grid for the rapid-scroll regression. Disable parallel testing to keep the cache.
The test opens the share sheet without choosing a recipient.

The [scripted camera](../tests/FujiPTPTests.swift) constructs synthetic replies.
It checks initialization, command order, changed metadata, D621, JPEG chunk
offsets, publication collisions and errors. Its synthetic bytes test transport
integrity only. The simulator renders actual cached JPEGs separately. Neither
exercise validates the radio exchange, firmware response variants, transfer
throughput, or durable card identity. The first release scope is foreground
JPEG browsing. RAW, movies, date-window paging and cross-card reconciliation
remain open.
