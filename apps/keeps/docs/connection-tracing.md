# Measuring Frame Link connections

The everyday target is one action from a saved camera to a usable photo.
For the first round, aim for a visible response within 100 ms, a median
under 5 seconds to the first live tile and 95% under 10 seconds. These are
proposed product goals. The [first measured Mac run](camera-speed.md) took 14.955 seconds.
The trace measures the decoded grid image being assigned in SwiftUI, not
the exact display refresh. Measure tap feedback separately by screen recording.

## Capture a few real attempts

1. Leave other camera apps closed. Start Frame Link on one device. Keep the
   camera powered on and in shooting mode. Keep the app in front.
2. Press Connect. On a new device follow the pairing guide first. Only
   confirm matching numbers. Timing starts at Find my camera or Connect.
   The manual guide is excluded. System prompts and time spent confirming
   codes are included.
3. Wait until you see a **new** preview. Scroll, import a JPEG if desired,
   then disconnect. If it fails, leave the trace intact and retry once.
   No need to remove a good pairing.
4. Try three saved-camera runs. Note if the camera was asleep, already on
   camera Wi-Fi, or just switched on. These are different starting conditions.
   Note any manual Wi-Fi intervention. The app cannot infer these reliably.

Mac connects may interrupt internet access. Frame Link does not restore the
previous network. On this Mac the sidebar's **Connection traces** button opens
the local folder. Read all recent Mac attempts from the repository with

```sh
python3 scripts/connection-report.py --detail
```

On iPhone open **Files → On My iPhone → Frame Link → Traces**. Copy only the
desired run files to the Mac. Pass their paths or a directory to the same
script. Use `--demo` for the Mac simulation instead. The iPhone Simulator
walkthrough doesn't make a connection. The app never uploads traces.

## Interpreting an attempt

```text
start   scan* → link → services → confirm* → register*   * new camera
                            ↘ refresh                    saved camera
        network_read → ap_start → ap_ready → wifi_join
        tcp_connect → initialize → session_open → access_wait
        gallery_setup → object_list → ready
        first_preview → first_tile → twelve_previews
        download → saved → closed
```

| Interval | What to investigate |
| --- | --- |
| link → services | Bluetooth wake and reconnect. Repeated link marks are retries. |
| services → network_read | GATT discovery, confirmation and subscriptions. |
| ap_start → ap_ready | Time the camera takes to advertise readiness after the launch request. |
| wifi_join → tcp_connect | OS association and prompts. A successful OS call alone cannot prove reachability. |
| tcp_connect → initialize | Photo service availability including TCP retries. |
| session_open → ready | Camera access, configuration and handle list. Mac logs access_wait only if it waits. |
| gallery_setup → object_list | Mac detail includes extension_info, extension_thumb, folder_index, date_index and object_count if reached. |
| ready → first_preview | Request scheduling, metadata, JPEG transfer and file write. |
| first_preview → first_tile | Grid decoding and UI scheduling. Lazy grids may prepare tiles just outside the viewport. |
| download → saved | The selected batch, including file publication and any iOS edits. |
| focus_start → focus_ready | One temporary JPEG on Mac or iPhone. Excludes the focus delay, queue wait and display decoding. |
| original_start → original_ready | One fresh import, including file publication. |
| reuse_start → original_ready | Local copy of a verified temporary original. |

On iPhone the initial metadata check for an import precedes the start marker.
On Mac the check is inside the interval. The detailed timeline shows
`embedded_hit` or `embedded_miss` when the viewer finishes inspecting the
first chunk of an active transfer. A `detail_hit` means the viewer loaded a
screen-sized preview from disk. None of these are original imports.

For the last three rows the completion count is the file length in bytes.
The detailed report labels local copies separately from camera transfer rates.
`warm_preview` marks the first metadata-verified cache hit. Look for `ap_busy`
and `ap_retry` for a transient launch failure. TCP reasons are best-effort
categories. Earlier versions recorded only the last phase.

The report uses elapsed milliseconds and shows the largest interval before
the first tile. Repeated attempts appear individually in detail. An empty
card has no tile. A failed or timed-out run records its last stage. An open
or truncated run can lack a terminal event. Inspect how many runs reached a
tile before comparing medians. The report groups by platform and connection
mode and withholds p95 until 20 tiles. Keep cold and warm trials in separate
folders for analysis. A phone with a stale saved ID can fall back to scanning
during a reconnect. Look for scan in its detail.

Mac helper markers are timestamped on delivery to the app. iOS instruments
the callbacks directly. Live measurements include any UI scheduling delay.
On Mac the persistent session defers D621 to the validated object-list step
to avoid reading the whole card index twice. Verify this sequencing on the
X-T30 III before treating it as a speedup.

## Storage and privacy

Each attempt appends a local JSON line per milestone with version, platform,
mode, elapsed milliseconds, event and optional count. The newest 30 files
are retained per trace folder. The Mac folder is
`~/Library/Application Support/FujiGalleryPrototype/Traces`. Demo runs
use the separate FujiGalleryPrototype-Demo folder. Traces have no device
identifiers, filenames, photos, SSIDs, passwords, codes or raw error strings.
File timestamps and counts can reveal usage. Standalone probe logs, old
diagnostics, pairing.json and photo caches are separate and may be sensitive.
Do not share the whole support folder.
