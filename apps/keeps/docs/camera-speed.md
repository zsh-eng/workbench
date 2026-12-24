# How fast could Frame Link feel?

**A frame in 150 ms is a useful design target.** Our measured cold connection took
14.955 seconds. Getting close to a 100× reduction in the wait means having the
right pixels on the Mac by the time someone opens the app. The following separates
the current apps, measurements on an earlier Mac build, and a proposed change
to camera firmware.

## Where the first 15 seconds went

One successful saved-camera run on the X-T30 III, trace `5059DE23`. These are
intervals between app milestones. They include scheduling and OS overhead.

| Step | Duration | Elapsed |
| --- | ---: | ---: |
| Bluetooth reconnect, refresh and request Wi-Fi | 2.712 s | 2.712 s |
| Camera reports access point ready | 1.303 s | 4.015 s |
| Handoff, macOS Wi-Fi join and launch first TCP attempt | 4.773 s | 8.788 s |
| TCP retries until PTP initialization starts | 3.817 s | 12.605 s |
| Open session and prepare gallery | 2.155 s | 14.760 s |
| Get 3,083 handles | 20 ms | 14.780 s |
| Fetch first preview and assign decoded image to grid | 175 ms | 14.955 s |
| Finish writing first 12 previews | 1.075 s | 16.030 s |

The two Wi-Fi and TCP intervals add up to 8.59 s. We do not know exactly when
an IP address and camera service were both usable. The trace before this one,
`E069C739`, stopped 92 ms after the Wi-Fi launch request. It did not record a
reason. These two observations are too few to estimate a typical connection time.

The 204 preview files totalled 8.13 MB. Their median gap was 107 ms. The first
12 took 1.25 s after the handle list and weighed 482,072 bytes. At 3 MB/s that
payload alone would take 161 ms. That is a useful budget for a batched protocol.
The gap also includes per-object requests, camera processing and file handling.
A faster decoder alone would have saved at most about 10 ms on the first tile.

## How long does a full JPEG take?

There were no full JPEG imports in that session. Six older, completed camera
transfers of 9.16–15.62 MB logged 2, 3, 3, 3, 4 and 6 whole seconds in the
download loop. The old timer truncated fractions. Together those 73.66 MB
took 21 to under 27 seconds, about **2.7–3.5 MB/s** excluding setup. Treat these
as a historical range until we have new traces of individual imports.

The Mac reported a 72.2 Mb/s link in both directions during the successful run.
The channel was busy for 55–71% of the sampled intervals. A raw rate of 9.025
MB/s leaves a best-case floor of 1.44 seconds for a 13 MB image even before
overhead. At 3 MB/s it takes about 4.3 seconds. A 100× improvement over those
historical transfers requires 2.2–2.8 Gb/s of payload. Fujifilm lists 2.4 GHz
802.11b/g/n for this model and gives no maximum JPEG transfer rate.
[Fujifilm X-T30 III specifications](https://app.fujifilm-dsc.com/en-int/manual/x-t30-iii/technical_notes/spec/index.html)

## What Frame Link can do with stock firmware

- On foreground entry while disconnected, listen for a paired camera for up
  to three seconds if Bluetooth permission already exists. A positive hint
  expires within 15 seconds. This does not connect, request camera Wi-Fi or
  establish that the camera is switched on. Connect still works without a hit.
- Keep the previous gallery visible through setup. Fetch the first handle live.
  For later JPEGs, compare live metadata with the saved manifest before
  skipping the thumbnail request. Identical metadata is possible across cards.
  The camera would need to expose a persistent identity for a stronger check.
- Prioritize the open photo and the filmstrip around it. When **Auto HD** is
  on, pause on a verified JPEG for 850 ms (160 ms when zoomed). Let the
  nearest three previews on each side finish first. Rapid paging cancels a
  queued request. An active transfer finishes before other camera work resumes.
  Turn Auto HD off for fast culling. Manual HD requests still work.
- Inspect the first chunk of an HD transfer for a larger embedded image.
  Use it only if it exceeds 640 pixels and has the expected aspect ratio.
  This adds zero PTP requests and saves no transfer bytes. A synthetic JPEG
  exercises the path. The X-T30 III may have no such preview.
- Save a display copy up to 2,048 pixels from completed originals in a
  96 MiB disk cache. On a return visit, a hit avoids automatic original
  transfer at normal zoom. Zooming with Auto HD or requesting the original
  explicitly can still fetch it. This cache is never an import source.
- Keep one temporary original. Render it at up to 4,096 pixels on Mac or
  3,072 on iPhone. Reuse its bytes for Import after a fresh identity check.
  Only an explicit import saves the original to Downloads (Mac) or Files
  (iPhone). Replacement or normal shutdown removes the temporary file.
  A crash can leave a file.
- On Mac, retry a refused Wi-Fi launch once after 200 ms only when the camera explicitly
  reports transient error 2. Check TCP readiness at shorter intervals during
  startup. Once PTP has started we never replay a failed transaction.

### Next measurement

Run the [connection report](connection-tracing.md) after a cold connection,
a reconnect with the same card and a session with Auto HD off. Keep manual
Wi-Fi interventions separate. For HD, pause on one JPEG until **Full JPEG**,
select and import it before paging away, then import another with Auto HD off.
Compare focus time, local reuse and fresh import. Check whether the first new
preview after the HD transfer still loads. That tests the camera's return to
gallery mode. The current changes have been tested offline only.

## If we could change the camera

The useful shift is to start work at the shutter press. This is a proposed
firmware interface. No such endpoint has been confirmed on the camera.

```text
Shutter       camera JPEG pipeline       paired Mac
   │          ┌─ tiny preview ─────────► latest shot over BLE, if connected
   ├─────────►├─ update card journal ──► remember which frames changed
   │          ├─ gallery preview pack ─► first screen in one Wi-Fi response
   │          └─ 1–2 MP screen JPEG ───► focused frame, ahead of bulk work
   └─ SD original ── resumable chunks ► preferred shots, then queued imports
```

1. **Keep a journal per card.** Use a card generation, a monotonic change
   counter and stable photo IDs. Log deletes and edits. On reconnect ask for
   changes since the last counter. A card change or missing history forces a
   new index. Avoid treating timestamps as identity.
2. **Send the last shot while Wi-Fi wakes.** Try a 4–8 KB preview over an
   existing paired Bluetooth connection. Benchmark coexistence, battery and
   latency while shooting. Keep background sharing opt-in and suspend it when
   the camera needs its buffer for a burst. A sleeping, disconnected camera
   cannot promise a live frame on tap.
3. **Return pixels in the first response.** Include the newest dozen previews
   in a single indexed response. If the last frame is already local, show it
   immediately and verify freshness with the journal. Label stale images.
4. **Let focus interrupt bulk work.** With a hypothetical 300 KB screen JPEG,
   payload time at 3 MB/s is 100 ms. Split originals into 128 KB chunks and
   reprioritize between chunks, about every 43 ms of payload time. Pipeline
   chunks so that each one does not incur a separate round trip. Resume by
   photo ID and offset and verify the complete file before publication.

The first experiment would be a camera simulator serving the same preview
files with the measured bandwidth and latency. Compare 12 individual fetches
with one packed response, then move focus during an import. Measure first
visible frame, time to a sharp frame, wasted bytes and time to save. A real
camera implementation would need supported firmware access. For materially
higher sustained original-file throughput, benchmark a direct card reader or
a companion with a faster radio and a fast path to the card.

## Mac grid benchmark

Run `bash scripts/bench-gallery-grid.sh` on a Mac with at least five indexed
camera previews. It copies up to 204 preview files into a temporary directory
and repeats the index to 10,000 slots. The optimized harness drives an offscreen
892 × 698 pt AppKit scroll view and times scrolling and synchronous layout.
It reports native view count including spares. Decoder callbacks can run
between samples. It excludes GPU presentation, display refresh, user input,
SwiftUI chrome, camera latency and the time between steps.

| Vertical distance per update | Initial native grid p95 | Recycled layers p95 |
| --- | ---: | ---: |
| 32 pt | 2.46 ms | 0.73 ms |
| 142 pt (one row) | 3.78 ms | 1.18 ms |
| 698 pt (one screen) | 18.51 ms | 4.64 ms |

Each column is one local run with 204 cached JPEGs. The first column is the
initial AppKit implementation at `d564514`. There is no comparable timing
for the former SwiftUI grid. In the second run 60 views sufficed at peak.
All 740 synchronous updates finished within 8.33 ms in this sample. Three
additional runs with the iPhone simulator active brought the total to 2,960
updates. One exceeded 8.33 ms (10.10 ms). Across the four runs the one-row
p95 ranged from 0.81 to 1.57 ms and the full-screen p95 from 2.73 to 6.38 ms.
The result is sensitive to machine load and cache residency. Confirm actual frame pacing
in Instruments with a ProMotion display on a Release build while scrolling
both a cached gallery and a live session. Look for hitches during cache misses,
window resizing, long jumps and simultaneous thumbnail arrival.
