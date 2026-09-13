# libfuji

C library based on [libpict](https://github.com/petabyt/libpict) to connect to Fujifilm digital cameras over WiFi and USB.

Implements support for:
- Wireless communication mode (Xapp/Camera Connect)
- Legacy and secure Bluetooth pairing modes
- PC Autosave mode
- Wireless tether shoot/USB tether shoot (X Acquire)
- Raw conversion mode (Raw Studio)

Projects using this:
- [fudge](https://github.com/petabyt/fantasyfudge)
- [imgui app](https://github.com/petabyt/fudge-desktop-legacy)

For the photo-browser project, start with [the practical protocol guide](docs/practical-photo-browser-guide.md):
connection diagrams, caching examples, transfer rules, and the next prototype steps.

## PTP/IP connection probe

The optional CLI can connect to an already-reachable camera, complete the Fuji
PTP/IP setup sequence, and print the object count and basic metadata.

```sh
git submodule update --init --recursive
cmake -G Ninja -B build -DLIBFUJI_INCLUDE_CLI=ON
cmake --build build
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac
```

The probe defaults to the XApp transport and prints metadata for the first 20
objects. Use `--limit 0` to list all objects, `--transport legacy` for the older
Camera Remote wireless mode, or `--client-name NAME` to change the name sent in
the Fuji handshake. For XApp handoff, this name must currently match the name
registered over Bluetooth.

After listing the handles, use `--thumbnail HANDLE OUTPUT` or
`--download HANDLE OUTPUT` to transfer one object. The output path must not
already exist. Both paths are verified on an X-T30 III:

```sh
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --thumbnail 1 /private/tmp/fuji-thumb-1.jpg
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --download 1 /private/tmp/fuji-original-1.jpg
```

For an application, use `--gallery OUTPUT_DIR` to write all requested
thumbnails plus an atomic `gallery.json` manifest in one PTP session. Use
`--download-handles LIST OUTPUT_DIR` to transfer selected originals in one
session:

```sh
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --limit 0 --gallery /private/tmp/fuji-gallery
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --download-handles 1,4,9 "$HOME/Downloads"
```

The gallery command replaces only its managed thumbnail files and manifest.
The multi-download command does not replace existing originals. It adds the
camera handle to a filename when it must select a new output name.

The probe does not pair over Bluetooth, start the camera's WiFi network, or
join that network. Complete those steps before running it. Each invocation
performs one action, closes its PTP session, and can require a fresh camera
handoff before the next invocation.

Each probe writes the complete command output to a timestamped file in
`probe-logs/`. The directory is ignored by Git. This keeps failed and interrupted
attempts available during protocol debugging.

See [the XApp protocol map](docs/xapp-protocol.md) for the verified handshake,
BLE service and characteristic names recovered from XApp 2.7.6, PTP/IP
operations, and the current firmware-analysis boundary.

## macOS Bluetooth pairing probe

The macOS-only Bluetooth probe uses CoreBluetooth to test Fuji pairing and the
WiFi handoff. Build it with Xcode's Swift compiler:

```sh
bash scripts/build-bt-probe.sh
build/fuji-bt-probe scan
build/fuji-bt-probe pair --name X-T30 --client-name libfuji-mac
build/fuji-bt-probe handoff --timeout 300 --hold 180
```

Before `pair`, select `PAIRING` on the camera. During secure pairing, macOS can
show a numeric-confirmation dialog. Confirm that the Mac and camera show the
same number. The probe enables the known Fuji notification channels and waits
15 seconds for confirmed app-session activity. The reference implementation
treats `F915... = 02 00` as a configured response. The X-T30 III instead sends
repeated `AD06... = 01 00` geotag-update requests after successful secure
pairing. Use `--hold SECONDS` to increase the interval. The probe logs all
payloads in hex.

The probe saves reconnect state in `.fuji-bt-state.json` only after the camera
confirms an active application session. Bluetooth attempt output is written to
`probe-logs/`. A successful probe disconnects after it saves the state. Do not
run `pair` again unless the camera registration or macOS Bluetooth bond has been
removed. Log messages include elapsed times for protocol-order analysis.

After pairing, the experimental `handoff` command reconnects through the saved
macOS Bluetooth bond, refreshes the Fuji application session, reads the camera
SSID and password, and sends the XApp picture-import request (`03 00`) through
`FUNCTION_LAUNCH_REQUEST` (`600655E6...`). This request comes from the XApp
2.7.6 APK: its `InCameraViewIng` request type is 3, while 4 is
`RemoteShooting`. The separate `AP_LAUNCH_REQUEST` characteristic
(`FB15C357...`) is present in the camera GATT table, but this XApp build does
not write it in the picture-import flow. The password is omitted from the
attempt log but printed in the terminal. If a camera reports that WiFi is
ready, join the shown network in macOS and run this command in a second
terminal:

```sh
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac --limit 5
```

Add `--join` to make the helper ask macOS to associate with the known camera
SSID and password. This changes the Mac's WiFi connection and can require
administrator authorization:

```sh
build/fuji-bt-probe handoff --join --timeout 300 --hold 180
```

The helper first uses `networksetup -setairportnetwork` for a directed join,
then sends the camera's function request. If the directed request fails, it
retries a CoreWLAN scan and associates with the strongest matching network,
logging its BSSID and RSSI. It prints the PTP command only after the camera
reports WiFi ready. It does not provide iOS's per-app WiFi prompt or keep the
Mac's previous WiFi network connected.

The `--hold` value controls how long the helper keeps BLE connected after the
camera reports that WiFi is ready. The overall `--timeout` must be longer than
the hold interval. The X-T30 III sends `01 80` when the access point is ready.
An initial `00 80` means that the access point did not start. The same `00 80`
can report that a previously ready access point has ended. Do not close the
Bluetooth helper before the PTP probe ends.

XApp passes the camera SSID, BSSID, and WPA2 password to the mobile OS network
manager. On iOS, this produces the system join alert. The macOS `--join` option
performs the same required network association, but it changes the Mac's
system-wide WiFi network instead of creating an app-scoped route.

### One-command thumbnail workflow

After the one-time pairing is saved, this command performs the complete flow:

```sh
build/fuji-bt-probe thumbnail /private/tmp/fuji-auto-thumb.jpg \
  --handle 1 --timeout 90
```

It refreshes the saved encrypted BLE session, asks macOS to join the camera
network, sends the image-import request, waits for the PTP endpoint, downloads
the thumbnail, closes the PTP session, and exits. It retries short PTP
connection failures for up to 20 seconds because macOS association can finish
after the camera reports that its access point is ready. The output path must
not already exist. The camera must be switched on before the command starts.

On the validated X-T30 III run, the complete command took 14.9 seconds. The
macOS-specific fast path starts the camera AP first because `networksetup`
cannot queue an SSID that does not exist. It repeats the directed join after
the camera reports AP-ready. This differs from XApp on iOS and Android, where
the operating system can accept the network request before the AP appears.

For speed, this command does not wait for the two periodic geotag notifications
used to prove a new pairing. A successful encrypted status exchange, client
identifier write, and notification setup are sufficient when reconnecting a
pairing that was already verified and saved.

### macOS gallery prototype

The native SwiftUI prototype shows the cached camera roll, reports the current
Bluetooth, WiFi, and PTP phase, lets you select frames, and downloads selected
full-size originals to `~/Downloads`.

Build and open it after the one-time camera pairing exists on this Mac:

```sh
bash scripts/build-gallery-app.sh
open build/FujiGallery.app
```

The build copies `.fuji-bt-state.json` into the app bundle. That small JSON file
identifies the macOS Bluetooth bond, but it does not contain or reproduce the
bond keys. The app works only on the Mac that owns the bond and with the camera
registration used to create it. Rebuild the app after a new pairing.

The app starts offline and can show its previous gallery cache from
`~/Library/Application Support/FujiGalleryPrototype/gallery-cache`. Switch the
camera on before you select **Connect Camera**. The app
then changes the Mac's system WiFi connection to the camera network. Internet
access can pause until macOS returns to the previous network.

The app now keeps one PTP session open for browsing and selected-original
downloads. It reads actual D621 handles, then loads visible thumbnails and a
small nearby window. The grid preserves camera order, not assumed newest-first
order. Each connection has new local IDs and cache paths. Cached frames are
view-only until verified in the current session. Select **Disconnect / Cancel**
to end the connection; idle sessions close after two minutes.

Preview bars and byte-progress bars move smoothly toward confirmed progress.
New thumbnails fade into place. Failed originals retain a `.partial` name;
complete originals are published without overwriting an existing filename.

The persistent workflow is **offline-tested, not yet camera-tested**. See the
[implementation and test handover](docs/gallery-session.md) for limits, logs,
the new CLI command channel, and the next bounded camera test.

To try the UI without a camera or any radio operations:

```sh
open -n build/FujiGallery.app --args --demo
```

The demo uses a separate cache and does not write originals to Downloads.

### Legacy Fudge Android App

The legacy version of the Fudge android app is available [here](https://github.com/petabyt/fudge-legacy-android).

In 2026 the Fujifilm-specific C code was split away from the app into this repository, and the existing git history was kept.

## Credits
- [furble](https://github.com/gkoh/furble) - MIT license
