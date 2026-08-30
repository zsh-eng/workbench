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

## PTP/IP connection probe

The optional CLI can connect to an already-reachable camera, complete the Fuji
PTP/IP setup sequence, and print the object count and basic metadata.

```sh
git submodule update --init --recursive
cmake -G Ninja -B build -DLIBFUJI_INCLUDE_CLI=ON
cmake --build build
build/libfuji-cli --probe-ip 192.168.0.1
```

The probe defaults to the XApp transport and prints metadata for the first 20
objects. Use `--limit 0` to list all objects, `--transport legacy` for the older
Camera Remote wireless mode, or `--client-name NAME` to change the name sent in
the Fuji handshake.

The probe does not pair over Bluetooth, start the camera's WiFi network, or
join that network. Complete those steps before running it.

Each probe writes the complete command output to a timestamped file in
`probe-logs/`. The directory is ignored by Git. This keeps failed and interrupted
attempts available during protocol debugging.

## macOS Bluetooth pairing probe

The macOS-only Bluetooth probe uses CoreBluetooth to test Fuji pairing before
the WiFi handoff is added. Build it with Xcode's Swift compiler:

```sh
bash scripts/build-bt-probe.sh
build/fuji-bt-probe scan
build/fuji-bt-probe pair --name X-T30 --client-name libfuji-mac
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
removed.

### Legacy Fudge Android App

The legacy version of the Fudge android app is available [here](https://github.com/petabyt/fudge-legacy-android).

In 2026 the Fujifilm-specific C code was split away from the app into this repository, and the existing git history was kept.

## Credits
- [furble](https://github.com/gkoh/furble) - MIT license
