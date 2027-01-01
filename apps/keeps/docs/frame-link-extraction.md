# Moving Frame Link into Workbench

**Move the product first. Change the camera implementation separately.**
Keep the current libfuji branch as the reference for real X-T30 III sessions,
protocol research and a fallback build. The proposed home is
`apps/frame-link/`, following Workbench's Arctic example of one product
with two native clients and product-specific shared sources.

## Where the dependency actually sits

```text
iPhone    Roll → CameraLink (BLE + Wi-Fi)
               → CameraTCP → FujiPTP (Swift) ──────────┐
                                                       │
Mac       GalleryController → fuji-bt-probe (Swift)     │
                                │ BLE + Wi-Fi          │
                                └→ libfuji-cli (C) ────┤
                                      ↑                ↓
                               libfuji + libpict   192.168.0.1:55740
```

The Mac helper stays alive during transfer. The Mac UI sends one command
at a time through a pipe. The worker owns the camera socket, writes files
and returns events. For example, after receiving the live handle list,
`thumb 1 42` asks for preview 42, `focus 2 42` fetches its temporary JPEG,
`download 3 42` verifies and imports it, and `quit 4 0` closes the session.
The fifth verb, `check`, reads metadata for a possible preview cache hit.
These five verbs are the [app interface](../tools/fuji-gallery-app/GalleryModels.swift),
not five camera opcodes.

The [Mac worker](../lib/gallery_session.c) depends on our changes to
[cli.c](../lib/cli.c), [fuji.c](../lib/fuji.c) and the handle decoder.
The C build also links `fp` and `libpict`. The inspected Mac worker dynamically
loads `/opt/homebrew/opt/libusb/lib/libusb-1.0.0.dylib` even for Wi-Fi.
This is a portability issue for another Mac. A stock upstream checkout
doesn't have our session interface. USB, tethering, RAW conversion, autosave,
older camera modes and firmware analysis are outside the current product.

## First import

Use a separate Workbench worktree based on a refreshed `origin/main`.
The current local Workbench checkout contains unrelated edits and diverges
from its remote-tracking branch. Preserve both repositories and record
source revision `911f51de9396a6e3126255d7e7513319aa1e266a` and libpict
`35c03042eb02f335859fe517086893aee520ac42` in the import commit. Keep a
recoverable copy of the local branch before retiring this checkout.

Start with an allowlist of committed files. Preserve relative paths in
the first commit so that file moves and behavior changes are reviewable
separately. The iOS project references four Swift files under `tools/`,
and the Mac build uses camera artwork and Swift files under `ios/`.

| Bring into the app | Contents |
| --- | --- |
| Native apps and assets | `ios/`, `tools/fuji-gallery-app/`, `tools/fuji-bt-probe/`, `tools/camera-icon/` |
| Offline checks | `tests/*.swift`, `scripts/test-ios-ptp.sh`, `scripts/bench-gallery-grid.sh`, `scripts/test-connection-report.py` |
| App tooling | `scripts/build-bt-probe.sh`, `scripts/run-ios-simulator.sh`, `scripts/seed-ios.py`, `scripts/render-camera.sh`, `scripts/connection-report.py` |
| Adapt before use | `scripts/build-gallery-app.sh` and `scripts/test-gallery-app.sh` currently invoke CMake in this repository. Accept explicit worker and fixture paths instead. |
| Product notes | Adapt the [field guide](iphone.md), [session guide](gallery-session.md), [timings](camera-speed.md), [tracing](connection-tracing.md) and [protocol primer](practical-photo-browser-guide.md). Fix source links and keep upstream attribution and applicable license notices. |

Leave C sources, C fixtures, submodules, research scripts and evidence here.
Exclude build products, user-specific Xcode state, personal team overrides,
photos, pairing records, logs and traces. The current uncommitted Xcode
changes need separate review. Use the committed project for the baseline.
Keep bundle IDs, helper identities, Application Support locations, pairing
format, cache paths and client names stable. Test that existing pairings and
cached photos survive a build from the new location.

## Transition and removal

1. **Keep the working Mac transport.** Build the reference worker and
   `fuji-gallery-fake` separately at the pinned revisions. Stage local
   artifacts into ignored build output. Package the real worker beside the
   Bluetooth helper. Run the Mac tests against the fake. Fail the live build
   clearly if its worker is missing. Keep iOS and offline demo builds free of
   this requirement. Avoid a permanent sibling checkout or committed binaries.
2. **Consolidate the Swift sources.** Move the shared models, queue, raster
   cache, trace, camera model, palette and UUIDs into app-local `Shared/`.
   Split `CameraTCP` from [CameraLink.swift](../ios/FrameLink/CameraLink.swift)
   and share it with [FujiPTP.swift](../ios/FrameLink/FujiPTP.swift).
   Keep platform-specific pairing and Wi-Fi handoff. Defer a Workbench-wide
   package until another product needs one.
3. **Compare two workers.** Add a Swift adapter behind the existing session
   interface, selected before connecting. Exercise both implementations
   against the same scripted scenarios. Compare metadata, events, saved
   bytes, progress, cancellation and terminal errors. Keep one owner of the
   camera socket. Never switch workers and replay an in-flight command.
4. **Retire C from the app after hardware verification.** Keep the C build
   here as a diagnostic reference. Replace the C fake in the app suite
   with a Swift fixture. A clean Workbench checkout should then build both
   apps without CMake, libusb, this checkout or locally staged helpers from it.

### Details that could break a seemingly straightforward port

- The Swift hello currently hardcodes `FrameLink-iOS`. On Mac, pass the
  saved Bluetooth client name (default `libfuji-mac`) through to PTP.
  Validate the UTF-16 name against the fixed 82-byte packet before padding.
- C accepts an already-open session response and allows some gallery
  setup errors. Swift requires success. Capture the actual responses before
  deciding which exceptions to support. Preserve pre-PTP TCP retry behavior,
  deadlines and cancellation. The Mac helper treats exit 75 specially.
- The Mac UI validates `.fuji-*.partial` names in the current generation.
  Swift currently uses a temporary UUID-named JPEG. Reconcile this contract
  explicitly, including the first-chunk preview and cleanup on disconnect.
- Preserve the real D621 handle order, fresh metadata before thumbnail or
  reuse, D226 original-size mode and the return to gallery mode. Test
  missing temporary files, changed metadata and duplicate output names.

## Evidence and release check

In a temporary `apps/frame-link/` tree exported from the committed revision
without C sources, the iOS simulator build, Swift PTP tests and crop tests
passed. The Mac UI and BLE helper compiled independently. With locally
staged worker binaries, the Mac bundle passed signature verification, the
gallery suite passed and all nine worker fixture tests passed. The audit
ran the Swift compilation and packaging sections of the scripts separately
to bypass the current CMake coupling. The normal scripts still need adaptation.

The extracted TCP class compiled alongside Swift PTP for macOS 13. The
scripted tests substitute an in-memory stream, so they did not exercise
TCP or the radio. On the X-T30 III, compare separate sessions with each
worker on the same card. Reconnect, browse, zoom, import the focused JPEG,
import a second JPEG, load another preview, disconnect and reconnect.
Compare file contents and [trace timings](connection-tracing.md). Verify
both a cold start and a warm cache. Only then switch the default.
