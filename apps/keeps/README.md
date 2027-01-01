# Keeps

Browse a Fujifilm X-T30 III, inspect photos in a lightbox and import the
originals you pick. The Mac and iPhone apps each talk directly to the camera.
Both can show cached previews with the camera switched off.

## Start here

From the Workbench root on a Mac with Xcode and CMake installed, run

```sh
bun run heavy bash apps/keeps/scripts/build-gallery-app.sh
open apps/keeps/build/Keeps.app
```

For iPhone, open [Keeps.xcodeproj](ios/Keeps.xcodeproj) in Xcode and select
the Keeps scheme. To try a booted iPhone simulator with your Mac's cached
previews, run `bun run heavy bash apps/keeps/scripts/run-ios-simulator.sh`.

The rest of this guide and the diagnostics use paths relative to `apps/keeps`.
On a shared development Mac, use Workbench's `bun run heavy` for builds and tests.

## iPhone

Keeps targets iOS 18+. For local device signing, put
`DEVELOPMENT_TEAM = YOUR_TEAM_ID` in the ignored `ios/Signing.local.xcconfig`.
The default build lets you join the camera network manually with a Personal
Team. See the [iPhone field guide](docs/iphone.md) for testing on a device
and enabling automatic Wi-Fi join with a provisioned team.

## Mac

The app opens offline with any cached previews. Switch on the X-T30 III and
click **Connect** (⌘K). A new Mac shows **Pair camera** and an interactive
button guide. Check the confirmation numbers on both devices before accepting.
The app requests camera Wi-Fi, which can interrupt the Mac’s internet access.
It does not automatically restore your previous network.

The Mac looks for `pairing.json` under
`~/Library/Application Support/FujiGalleryPrototype`. Registration stays
outside the app bundle. A saved registration depends on this Mac’s Bluetooth
bond. It is separate from the standalone CLI's `.fuji-bt-state.json`.

Click a photo to inspect it. Drag, use the arrow keys or click a filmstrip
preview to browse. Double-click to zoom, drag to pan, press R to rotate the
preview for this session and Space to select it. Escape returns to the grid.
**Auto HD** fetches a temporary full JPEG after you pause on a live photo
for 850 ms. Switch it off to keep the camera free for previews. An active
transfer finishes before the next camera request. **Import to Downloads**
(⌘I) saves selected originals without overwriting files and can reuse the
temporary JPEG. Offline previews are view-only.
Disconnect ends the session. Idle sessions close after two minutes.

To try the UI without Bluetooth, Wi-Fi changes or original-file writes,
quit the regular app and run the following command. Add `--cached-demo`
to use local camera previews in place of generated samples.

```sh
open -n build/Keeps.app --args --demo
```

See [measured speed and the firmware design](docs/camera-speed.md),
[timing your connections](docs/connection-tracing.md) and
[the offline checks and next camera test](docs/gallery-session.md).
The new Wi-Fi retry, preview reuse and Auto HD still need a real camera run.

## Development

Run `bun run heavy bash apps/keeps/scripts/test.sh` from the Workbench root for
the offline suites. They cover the Mac gallery and camera worker, Swift PTP,
cropping, traces and scheduling. They do not connect to a camera.

- [Practical protocol guide](docs/practical-photo-browser-guide.md) explains how a photo gets from card to screen.
- [Camera diagnostics](docs/probes.md) covers Bluetooth pairing, handoff and the standalone CLI.
- [Migration notes](docs/migration.md) describe the source history, retained identifiers and remaining C dependency.
