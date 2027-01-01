# Keeps in Workbench

The app moved from the libfuji fork at `19865adbc5eda75cd7b94aa76189da414ab14f85`.
The 38 local commits were replayed under `apps/keeps` with the original
author, date and a `Source-commit` trailer. Parent and tree changes give the
imported commits new Git IDs. From Workbench, find a change with

```sh
git log --grep='^Source-commit: 19865ad' -- apps/keeps
git log --follow -- apps/keeps/Shared/FujiPTP.swift
```

## Runtime boundaries

- iPhone runs the Swift PTP client in process. The protocol and TCP stream
  live in [Shared](../Shared) alongside the shared preview and UI code.
- [Mac](../Mac) packages a Bluetooth helper and a C PTP worker. The latter
  still owns the live Wi-Fi session, original downloads and cancellation.
  Both are built from source inside this app.
- [CameraWorker](../CameraWorker) contains the session code and the Wi-Fi
  subset derived from libfuji `9248249d6e3490c7bcbc64fb5819ce767f0b3f2e`
  with the fork's changes and libpict `35c03042eb02f335859fe517086893aee520ac42`.
  CMake uses the no-USB backend. No submodule, libusb or external checkout
  is required. The Mac bundle includes [license notices](../THIRD_PARTY_NOTICES.txt).

The display name is Keeps. Keep the existing bundle identifiers
(`local.libfuji.gallery` and `local.libfuji.FrameLink`), helper identifiers,
Bluetooth client names, `FujiGalleryPrototype` support directory and iPhone
cache paths stable. Changing these can strand registrations or previews.
The standalone CLI uses a separate local state file. Keep signing overrides,
pairing data, cached photos and traces out of Git.

## Research archive

The private migration backup contains full Git bundles for the source
repository and its submodule. The original research notes and experimental
scripts remain there, outside the product history. In a restored source
checkout, read the full notebook with

```sh
git show 19865ad:docs/reverse-engineering-findings.md
```

For day-to-day work start with the [protocol map](xapp-protocol.md) and
[practical guide](practical-photo-browser-guide.md).

## Before retiring the C worker

Compare a Swift adapter with the C worker against the same scripted
scenarios. Select one worker before opening the socket. Never replay an
in-flight command on another worker.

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

On the X-T30 III, compare separate sessions with each
worker on the same card. Reconnect, browse, zoom, import the focused JPEG,
import a second JPEG, load another preview, disconnect and reconnect.
Compare file contents and [trace timings](connection-tracing.md). Verify
both a cold start and a warm cache. Only then switch the default.
