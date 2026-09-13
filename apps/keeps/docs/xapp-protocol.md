# Fujifilm XApp protocol map

This document separates behavior verified on an X-T30 III from behavior found
only by static analysis. It covers XApp 2.7.6 and the current libfuji probe.

## Evidence labels

- **Verified**: observed in a successful physical-camera probe.
- **XApp**: name or sequence recovered from the XApp 2.7.6 DEX bytecode.
- **Library**: implemented in libfuji or inherited from earlier camera tests.
- **Firmware**: recovered by static inspection of the supplied firmware;
  not proof that a physical session took that path.
- **Unverified**: a protocol surface exists, but its payload or X-T30 III
  behavior has not been tested.

## End-to-end image-import sequence

1. **BLE discovery and secure pairing — Verified**
   - The X-T30 III advertises service
     `A9D2B304-E8D6-4902-8336-352B772D7597`.
   - macOS creates the encrypted Bluetooth bond and confirms the numeric code.
   - The client reads `F557D96B...`, changes byte 3 to `0x20`, and writes the
     four-byte value back.
   - The client writes its name to `85B9163E...`. The validated name is
     `libfuji-mac`.
   - The client subscribes to the camera-state and camera-setting notification
     characteristics. Repeated `AD06C7B7... = 01 00` messages confirm an active
     X-T30 III application session.

2. **WiFi handoff — Verified and XApp**
   - Read SSID from `BF6DC9CF...` and passphrase from `E809256A...`.
   - XApp can queue the network request through Android's
     `WifiNetworkSpecifier` before AP start. The macOS prototype instead
     starts the AP first and joins after AP-ready; `networksetup` cannot
     queue an unavailable SSID. It also has a CoreWLAN fallback.
   - Write little-endian `03 00` to `600655E6...`, named
     `CHARACTERISTIC_FF_FUNCTION_LAUNCH_REQUEST` by XApp.
   - Wait for `A68E3F66... = 01 80`, named `CHARACTERISTIC_FF_AP_STATE`.
   - An initial `A68E3F66... = 00 80` was observed when the camera did not
     start its access point. After a successful session, the same value can
     report that the access point has ended.
   - The X-T30 III access point uses `192.168.0.1` for the camera.

3. **Fuji PTP/IP setup — Verified and Library**
   - Open TCP port `55740`.
   - Send the 82-byte Fuji initialization packet: packet type 1, Fuji protocol
     version `0x8F53E4F2`, four fixed GUID words, and a UTF-16 client name.
   - The client name must currently match the BLE registration
     (`libfuji-mac`). A different name reached the socket but timed out at
     `OpenSession` in the preceding test.
   - Send PTP `OpenSession` (`0x1002`) with session 1 and transaction 1.
   - Read Fuji's event property `D212`. The successful camera state was 6
     (`FUJI_REMOTE_ACCESS`).
   - Set client state `DF01` to 20 (`FUJI_MODE_REMOTE_IMG_VIEW_XAPP`) and run the
     XApp gallery setup operations.

4. **Gallery and transfer — Listing, thumbnail, and original verified**
   - XApp gallery setup uses the vendor search and extension operations in the
     table below. It then reads image-import properties `D620` and `D621`.
   - The successful probe reported 33 image objects and read metadata for JPEG
     handles 1 through 5.
   - Standard `GetThumb` (`0x100A`) is verified on the X-T30 III. Handle 1
     returned a valid 41,858-byte, 640x480 JPEG. XApp can also use Fuji
     `GetExtensionThumb` (`0x9055`) in other gallery modes.
   - Standard `GetPartialObject` (`0x101B`) is also verified. The camera returned
     a 12,854,368-byte, 6240x4160 JPEG in 1 MiB chunks. XApp can use Fuji
     `GetExtensionPartialObject` (`0x9056`) in other gallery modes and permits a
     camera-reported chunk size up to `0x00BFFFE0` bytes.
   - The current CLI exposes the verified standard thumbnail and partial-object
     paths. Object listing, thumbnail transfer, and full JPEG transfer all work
     on the X-T30 III.
   - The gallery prototype batches object metadata and standard thumbnails in
     one PTP session. It publishes `gallery.json` only after the complete batch
     succeeds, so an interrupted refresh keeps the previous usable manifest.
   - A selected-original operation reopens the temporary BLE, WiFi, and PTP
     session, then downloads all requested handles before it closes the session.

## Connection states and failure boundaries

Use separate states for the following steps. A successful earlier step does
not prove that the next step is ready.

| Step | Evidence available to the client | What it does not prove |
| --- | --- | --- |
| BLE app session | Encrypted status exchange and client-name write complete | Camera AP or PTP listener is ready |
| AP ready | AP-state notification `01 80` | Mac association, TCP connection, or accepted client identity |
| Wi-Fi associated | OS confirms association with the camera SSID | A usable route or a reachable listener at `192.168.0.1:55740` |
| TCP connected | The command socket connection succeeds | Camera peer selection or Fuji initialization succeeds |
| Fuji/PTP setup | Initialization, OpenSession, and required setup operations succeed | Object-handle listing or thumbnail transfer succeeds |
| Object list available | Handle enumeration or the library's local list construction succeeds | Every listed object is still available or cached data is current |
| Transfer complete | Expected object bytes are received and local file handling succeeds | The next session will reuse the same object handles |

**Library:** `fuji_probe_ip` in `lib/cli.c` calls `ptpip_connect`, then
`fuji_setup`, then `ptp_fuji_get_object_handles`. It prints
`PTP/IP handshake succeeded.` only inside the successful object-list branch.
Do not use that line's timestamp as the end of initialization alone. The
separate errors `TCP connection failed`, `Fuji PTP/IP handshake failed`, and
`Failed to list object handles` identify different boundaries.

There is an important prototype limit: the non-USB branch of
`ptp_fuji_get_object_handles` in `lib/fuji.c` does not send GetObjectHandles.
It builds handles `1..num_objects` from the count already obtained during
setup. It rejects count zero and -1 as a runtime error. Therefore this
particular listing error need not mean a new camera request timed out;
an empty store can also be reported as failure. A constructed handle list
is not evidence of stable object identity, actual storage enumeration, or
valid handles after a card change. Verify each object's metadata before
using persistent cache entries or downloading by a saved handle.

An empty count does not explain every setup stall. The access loop waits
for `DF00` to leave zero/unknown, independently of `D222`. That loop has no
local deadline; repeated event response errors can be treated as empty
progress. The helper's 20-second retry window is checked before launching
the CLI and after it exits, not as a running-child timer. A separate overall
helper timeout requests termination. See [the source-level distinction](reverse-engineering-findings.md#324-prototype-access-polling-and-empty-object-handling-are-separate-failures)
before diagnosing an empty gallery as a blocked camera object store.

**XApp:** CameraConnectModel limits its outer open loop to six calls with
argument 5000. Its 30000 budget is reduced per call rather than measured
against a clock. A cancellation flag can also reach its open-success
analytics branch without a successful open. These are app behaviors, not
camera timing guarantees. See [the DEX trace](reverse-engineering-findings.md#325-xapp-camera-open-retries-count-attempts-and-cancellation-can-report-success-analytics).

The current Swift app sets `Opening the camera object store over PTP/IP.`
on Wi-Fi association or a PTP-attempt line, before socket success. Treat that
text as a broad progress label, not evidence of an object-store fault. A new
client should emit structured phase-start/phase-end records, with elapsed
time, attempt ID, operation/transaction ID, and the original error value.
Keep credentials out of these records.

**Firmware:** the inspected listener path can accept TCP and then use an
internal ARP command to obtain the peer MAC. Depending on an internal
controller mode, it either matches that MAC against saved records or fills
record zero. A separate initialization path can also check the saved client
name. The mode and record contents cannot be inferred from a TCP success or
an AP notification. Retain the paired client name; do not invent a mode
switch or MAC override from these internal implementation details.

The ARP command's 1600 argument sets a 1.6-second worker cancellation timer,
not a client-visible deadline. Static analysis found a timer-context lifetime
defect, ignored shell status, and paths that can leave earlier output in the
caller buffer. These are not confirmed causes of the prototype's failures.
Do not wait exactly 1.6 seconds and assume the camera has recovered. Use a
separate client deadline and report the phase that exceeded it. Avoid parallel
connection attempts against the same camera while its session state is unknown.

For the underlying evidence, read [peer selection](reverse-engineering-findings.md#233-outer-readiness-dispatch-accepts-first-and-resolves-the-peer-mac)
in section 233, controller policy in section 236, and command handling
in sections 315–323 of the [firmware findings](reverse-engineering-findings.md).
This guide does not turn those static paths into physical-camera guarantees.

## Pairing-specific and reusable state

There are three different scopes of state:

### One Mac and one camera

- macOS stores the encrypted Bluetooth bond. This includes keys that the CLI
  cannot export or recreate from `.fuji-bt-state.json`.
- The camera stores a registration for the external device.
- `.fuji-bt-state.json` stores the macOS CoreBluetooth peripheral identifier,
  Fuji pairing mode, camera name, advertisement bytes, and client name needed
  to find and reuse that bond.
- `libfuji-mac` is the client name chosen for this prototype. It is not a Fuji
  constant. This pairing currently requires the same name in the BLE identifier
  write and the Fuji PTP/IP initialization packet.

Removing the camera from macOS Bluetooth, removing this Mac from the camera's
device list, or resetting camera connection settings invalidates some or all of
this state. Copying `.fuji-bt-state.json` to another Mac does not copy the bond.

### One camera model or camera unit

- The X-T30 III uses secure pairing and exposes the service set listed below.
  Other Fuji models can expose the legacy pairing service or omit capabilities.
- The WiFi SSID, passphrase, Bluetooth peripheral identifier, and camera device
  registration belong to this camera or this pairing. Read the WiFi values on
  each handoff; do not assume that they are permanent.
- Camera power is a session precondition, not pairing state. This X-T30 III can
  continue BLE advertising while its power switch is off, so an advertisement
  does not prove that the camera is ready for an image-import session.
- `192.168.0.1`, TCP port `55740`, camera state 6, AP-ready value `01 80`, and
  the standard thumbnail/full-JPEG operations are physically verified on this
  X-T30 III. They are likely shared by compatible XApp cameras but remain
  model-dependent until tested.

### General XApp protocol

- Secure service and characteristic UUIDs, the secure-status acknowledgement,
  function-launch values, search and extension PTP operations, and BLE
  auxiliary-file packet layouts come from XApp 2.7.6.
- The general session order is reusable: reconnect the OS bond, refresh the
  Fuji client identity, subscribe, read current WiFi credentials, request a
  function, join WiFi, then open PTP/IP.
- PTP sessions are temporary. Closing one PTP session does not remove the BLE
  bond or the camera's registered-device entry.

The macOS automated-thumbnail helper has one platform-specific ordering change.
It launches the camera AP before its effective WiFi association because
`networksetup` cannot queue an unavailable SSID. After AP-ready, it repeats the
directed join until macOS associates. The rest of the BLE and PTP sequence is
unchanged.

## Function-launch request values

XApp defines these little-endian 16-bit values for `600655E6...`:

| Value | XApp enum | Meaning |
| ---: | --- | --- |
| 0 | `None` | No requested function |
| 1 | `ImportImage` | Image-import function |
| 3 | `InCameraViewIng` | Browse images on the camera; verified handoff value |
| 4 | `RemoteShooting` | Start remote-shooting flow |
| 5 | `UpdateFirmware` | Start firmware-update flow |

XApp does not define value 2 in this enum.

## BLE services and capabilities

The following names and UUIDs come from XApp's `BTConstans.kt` DEX data. A
service name proves that XApp has code for the capability. It does not prove
that every camera exposes the service.

| Service | UUID | Capability |
| --- | --- | --- |
| Camera information (secure/RED) | `A9D2B304-E8D6-4902-8336-352B772D7597` | Product identity, serial, startup state, BLE version, WiFi MAC |
| Connected-device information (secure/RED) | `123D8F06-62A1-4935-9322-833C531EE225` | Secure pairing status, client identity, app identity, disconnect/error state |
| Camera state | `4C0020FE-F3B6-40DE-ACC9-77D129067B14` | AP, transfer, firmware, backup, restore, card, vital, and error state indications |
| Camera setting | `4E941240-D01D-46B9-A5EA-67636806830B` | SSID/passphrase, image resizing, IPTC, logging, location sync |
| Camera control | `6514EB81-4E8F-458D-AA2A-E691336CDFAC` | Function launch, AP launch, shutter, movie recording, power, backup/restore, firmware and log requests |
| Current location | `3B46EC2B-48BA-41FD-B1B8-ED860B60D22B` | Latitude, longitude, altitude, speed, and GPS time |
| Current time | `E872B11F-D526-4AE1-9BB4-89A99D48FA59` | Local date/time, UTC, and time zone |
| File transfer | `AF854C2E-B214-458E-97E2-912C4ECF2CB8` | Small auxiliary files: XLog/vital logs and settings backup/restore; not gallery images |
| Mounted-lens information | `15CA59FE-620C-464D-A987-223FAB660CDE` | Lens product, serial, and firmware version |
| Camera startup information (secure/RED) | `804DAA8E-FFEB-4AB3-8E75-6EDD7303208D` | Power state and remote-boot setting |

Important characteristic mappings:

| Name | UUID | Current status |
| --- | --- | --- |
| Connected device name | `85B9163E-62D1-49FF-A6F5-054B4630D4A1` | Pairing write verified |
| Secure identification/status | `F557D96B-8284-4667-8793-B971C1DECA2A` | Secure read/ack verified |
| Camera SSID | `BF6DC9CF-3606-4EC9-A4C8-D77576E93EA4` | Read verified |
| Camera WiFi passphrase | `E809256A-915C-4967-92E8-53B7D4CAD213` | Read verified; omitted from logs |
| Function launch request | `600655E6-3637-42F1-8FB2-44EFC5C63B13` | `03 00` verified for gallery handoff |
| AP launch request | `FB15C357-364F-49D3-B5C5-1E32C0DED038` | Present; not written by XApp's tested gallery flow |
| AP state | `A68E3F66-0FCC-4395-8D4C-AA980B5877FA` | `01 80` ready state verified |
| Transfer state | `BD17BA04-B76B-4892-A545-B73BA1F74DAE` | Unverified payload |
| Shooting request | `7FCF49C6-4FF0-4777-A03D-1A79166AF7A8` | Library has focus/shutter press/release payloads; X-T30 III unverified |
| Movie recording request | `861442AB-B94E-4935-90D9-41E291D91374` | Unverified payload |
| Power control request | `43070F6C-51E0-4887-86A7-5F762BDA5791` | Unverified payload |
| Location and speed | `0F36EC14-29E5-411A-A1B6-64EE8383F090` | Library has a candidate packed payload; safe real-data test pending |
| Backup / restore requests | `F14E7A88...` / `F1897EB9...` | XApp uses the BLE file service for settings data |
| Firmware request / state / file info | `B1307521...` / `049EC406...` / `20EA1FAC...` | XApp surface identified; no writes will be attempted during discovery |
| BLE file partial data | `AC0C799A-FA6C-4DF5-BBC5-BB95CCE7E6EA` | XApp packet parser recovered; used for auxiliary files rather than gallery images |

### BLE auxiliary-file format

This is a low-bandwidth file channel. It is separate from WiFi image import.

- XApp writes a preferred partial size of 120 bytes and a 32-bit file index,
  both little-endian.
- File information is 44 bytes: a null-terminated filename in bytes 0-39 and
  a little-endian 32-bit file size in bytes 40-43.
- A partial-data packet starts with a little-endian 16-bit sequence and a
  little-endian 32-bit size. File bytes start at offset 6. In the receive path,
  sequence `0xFFFF` marks the final chunk: the declared size includes its last
  two bytes, which contain the whole-file unsigned byte sum modulo 65536.
  Non-final declared regions contain data, not a per-packet checksum. See
  [the DEX evidence and offline decoder](reverse-engineering-findings.md#4-ble-auxiliary-file-receive-path).
- Transaction notifications contain a 16-bit state and 16-bit sequence. The
  states are error, start, transferring, file finished, file processing
  finished, all transfers finished, and none.
- Transfer-result writes use `0` failure, `1` success, `2` cancel, and `3`
  finish.

XApp uses this channel for XLog/vital logs and settings backup/restore. Static
analysis does not show normal JPEG, RAW, or movie imports through this service.

## WiFi PTP/IP image operations

Exact vendor operation codes recovered from `libFTLPTPIP.so`:

| Code | Native operation | Parameters |
| ---: | --- | --- |
| `0x9050` | `GetSearchModeDescAll` | No parameters; data from camera |
| `0x9051` | `SetSearchModeAll` | No command parameters; data to camera |
| `0x9052` | `GetSearchModeAll` | No parameters; data from camera |
| `0x9053` | `GetSpecifiedObjectCountGroupByDate` | Two 32-bit parameters; data from camera |
| `0x9054` | `GetExtensionObjectInfo` | Object handle |
| `0x9055` | `GetExtensionThumb` | Object handle |
| `0x9056` | `GetExtensionPartialObject` | Object handle, offset low, requested size, offset high |

The standard PTP alternatives are `GetObjectInfo` (`0x1008`), `GetThumb`
(`0x100A`), and `GetPartialObject` (`0x101B`). XApp selects standard or
extension reads from the gallery mode and object type.

## External-device capability map

The transport is important. A function that exists on USB is not necessarily
available in an XApp WiFi session.

| Transport | Main functions found in XApp | X-T30 III status |
| --- | --- | --- |
| BLE | Pair and identify the app; read WiFi credentials; start image import, remote shooting, or firmware update; sync time/location; power control; settings backup/restore; transfer logs and other small files | Pairing and image-import handoff verified |
| WiFi PTP/IP | Search and list images; read metadata and thumbnails; download images, RAW files, and movies; delete/rate images; remote capture and movie recording; live view; focus, zoom, exposure, aperture, shutter speed, ISO, drive mode, compression, GPS, and camera properties | Connection, JPEG listing, standard thumbnail, and full JPEG transfer verified; RAW, movie, delete, and remote shooting not yet tested |
| USB XSDK | Card-reader access; list/read/delete images; thumbnail and partial reads; tether capture; exposure and movie controls; RAW conversion; camera settings; camera/lens information; body and lens firmware update | Static XApp API inventory only |

### PTP/IP surfaces available after WiFi connection

- Image metadata, thumbnails, partial/full object download, and delete.
- Image-import folder/date queries and extended thumbnail/object operations.
- Remote live view on TCP port `55742`; event/control support also references
  port `55741`.
- Remote capture, movie capture, focus, exposure, aperture, ISO, film
  simulation, white balance, and many other Fuji device properties.
- USB card reader, USB/wireless tether, PC AutoSave, RAW conversion, camera
  settings backup/restore, and firmware-related paths exist in libfuji, but they
  are different camera modes and are not all available during XApp gallery mode.

Treat the property list in `lib/fujiptp.h` as a capability dictionary, not as a
claim that the X-T30 III permits every property in every transport mode.

### Separate PC-backup protocol

The supplied firmware links its `IMPORT /guest HTTP/1.1` sequence to a
caller that logs `wifi_pc_backup_start()`. This is evidence of a PC-backup
path, not a missing XApp gallery handshake step. The existing
`lib/discovery.c` also names ports 51540, 51541, and 51542 as PC AutoSave
notify, connect, and register ports. It implements the matching `NOTIFY`,
`IMPORTER`, and invite-server response fields.

Keep this text protocol separate from the XApp PTP command port 55740.
The PC-backup request can advertise `DSCPORT:55740`, but shared use of
that port does not make the discovery or setup sequences interchangeable.
No live PC-backup test was performed. See
[firmware caller evidence](reverse-engineering-findings.md#263-named-pc-backup-caller-and-existing-libfuji-counterpart).

## Supplied firmware artifact

- File: `~/Downloads/FWUP0037.DAT`
- SHA-256: `8a32087606b1ded920458042528054b3b0416fbb04873e6840cfde031abd0d79`
- Size: approximately 105 MiB.
- The file starts with little-endian `08 00 00 00`, followed by a 512-byte
  double-hex-encoded header. Decoding both hexadecimal layers produces a
  128-byte binary header whose first words are `00058101`, `00055921`, and
  `00058291`. Structured binary data begins at offset `0x204`.
- XOR each byte with `0xff` to obtain a useful analysis view. This exposes
  ARM64 code, ThreadX and Linux banners, a kernel configuration, and a compressed
  Linux filesystem. This does not establish the transform for the container
  header or produce an installable image. See [offline findings](reverse-engineering-findings.md)
  for offsets, extraction commands, and limits of the evidence.
- The segment table, load addresses, and integrity/signature fields still need
  analysis.

Firmware-update writes are intentionally out of scope for live probing until
that container and the XApp update state machine are understood. A malformed
update request can make the camera unusable.

## Current validation commands

Start BLE and WiFi handoff:

```sh
build/fuji-bt-probe handoff --join --timeout 300 --hold 240
```

List objects after the helper reports WiFi ready:

```sh
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac --limit 5
```

Transfer one thumbnail or one original to a new file:

```sh
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --thumbnail 1 /private/tmp/fuji-thumb-1.jpg

build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --download 1 /private/tmp/fuji-original-1.jpg
```

Build an application gallery or download multiple selected handles in one PTP
session:

```sh
build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --limit 0 --gallery /private/tmp/fuji-gallery

build/libfuji-cli --probe-ip 192.168.0.1 --client-name libfuji-mac \
  --download-handles 1,4,9 "$HOME/Downloads"
```

After saved pairing, the Bluetooth helper can automate the full BLE-to-PTP
path for the same operations:

```sh
build/fuji-bt-probe gallery /private/tmp/fuji-gallery --limit 0 --timeout 180
build/fuji-bt-probe download 1,4,9 "$HOME/Downloads" --timeout 300
```

The single-file CLI modes refuse to overwrite an existing output path. The
multi-download mode selects a unique filename instead. Each command still
writes a timestamped protocol log under `probe-logs/`.
