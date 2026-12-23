# A fast Fujifilm photo browser: the practical protocol guide

*A project-focused synthesis, 13 September 2026. Target: our X-T30 III and
macOS prototype. App evidence: Fujifilm XApp 2.7.6. Firmware evidence:
the supplied `FWUP0037.DAT`. No new camera test was made for this guide.*

## The short version

We have enough evidence to build a useful photo browser. We do **not** need
to finish reverse engineering the camera first.

The camera already supplies metadata, small previews, and full image data.
Our opportunity is to manage those operations well: show saved previews
immediately, establish one camera session, do visible work first, and save
only the originals the user selects.

The central rule is:

> Keep the local photo library independent of the temporary camera connection.

This guide builds that rule in order:

1. [The two connections](#1-two-connections-with-different-jobs).
2. [Pairing and the connection sequence](#2-pair-once-open-a-session-when-needed).
3. [What connected actually means](#3-connected-is-not-one-state).
4. [How the camera exposes photos](#4-the-camera-offers-objects-not-a-mounted-folder).
5. [How to make the picker feel fast](#5-make-visible-work-small-and-urgent).
6. [What we can safely cache](#6-cache-photo-data-not-old-camera-addresses).
7. [What a complete download means](#7-downloads-need-their-own-completion-rule).
8. [The app structure this suggests](#8-a-small-architecture-that-fits-the-protocol).
9. [What to build next, and what to defer](#9-a-bounded-path-to-a-better-prototype).

### How to read the evidence

| Label | Meaning |
| --- | --- |
| **Tested** | Recorded in earlier physical X-T30 III tests. Not a promise for every model or session. |
| **Source** | Present in the current prototype, inspected XApp code, or firmware analysis. It may not have been exercised on our camera. |
| **Design** | A proposed rule for our app, not an implemented feature or a camera guarantee. |

Examples with invented photos, page sizes, or timings are explicitly marked.
Protocol constants are kept close to the explanation that needs them. The
[research archive](reverse-engineering-findings.md) holds the detailed traces.

## 1. Two connections with different jobs

Think of Bluetooth as the setup channel and Wi-Fi as the photo channel.

```text
                         OUR MAC                         CAMERA

  Setup and status       Bluetooth  <----------------->  BLE services
                         identify this app               report state
                         read network credentials        start Wi-Fi

  Photos and commands    PTP client <--- TCP / Wi-Fi ---> PTP service
                         list, read metadata              image index
                         fetch previews and originals     SD-card files

  Offline browsing       Local cache                     no link needed
```

**Tested:** Bluetooth pairing and the Wi-Fi handoff work. The PTP connection
has listed images, fetched thumbnails, and downloaded full-size JPEGs.

Bluetooth exposes *characteristics*: named values that we can read, write,
or subscribe to. The name is a UUID. For our purposes, the important values
are client identity, Wi-Fi credentials, function request, and AP state.

PTP means Picture Transfer Protocol. Over this Wi-Fi connection, we use
Fuji's PTP/IP setup and then issue image operations. It is not a web API or
a mounted network drive.

**Example:** Clicking **Connect Camera** requires Bluetooth and Wi-Fi.
Scrolling yesterday's cached thumbnails requires neither. Clicking
**Download Original** requires a valid PTP session, unless that original is
already on the Mac.

### Why Wi-Fi sharing alone was not enough

Knowing the network password gets us onto the network. It does not register
our app with the camera or complete its PTP session setup. Earlier tests
reached TCP with a different client name, but then stalled at `OpenSession`.
Using the identity registered through Bluetooth worked.

That is evidence for retaining the paired identity, not proof that the
camera rejects all non-phone hardware. The successful Mac transfers show
that this workflow does not require a phone.

### Where Iroh and the home router fit

No Iroh step is needed for this product's endpoint: **get the selected file
onto this Mac**. A peer-to-peer layer between our own apps would be a separate
feature; the tested camera protocol does not use it.

The proven route is **Mac joins camera access point**. We have not established
a home-router route for this XApp gallery mode. PC AutoSave has a separate
setup protocol; it is not a missing step in this sequence.

The prototype changes the Mac's system Wi-Fi association. If Internet access
used the old Wi-Fi network, it can stop during the camera session. An
independent Internet path, such as Ethernet, is a separate networking setup;
this guide does not claim simultaneous association with two Wi-Fi networks.

Evidence: [protocol sequence and transport map](xapp-protocol.md),
[separate PC-backup path](reverse-engineering-findings.md#263-named-pc-backup-caller-and-existing-libfuji-counterpart).

## 2. Pair once, open a session when needed

There are three different lifetimes. Mixing them caused much of the early
debugging confusion.

```text
  Long-lived              Repeated for a camera visit       One operation
  --------------------    -----------------------------    -------------
  OS Bluetooth bond       Refresh Fuji app identity         Get metadata
  Camera registration --> Start AP and join Wi-Fi        --> Get thumbnail
  Saved pairing profile   Open Fuji/PTP session             Read a chunk

  survives normal         ends when we disconnect           ends at its
  disconnection                                             response
```

**Source:** `.fuji-bt-state.json` is a reconnect profile, not an export of
Bluetooth bond keys. macOS owns the bond. Copying the JSON to another Mac
does not pair that Mac. The app build currently embeds a copy, so a new
pairing requires rebuilding the prototype.

`libfuji-mac` is our chosen client name, not a secret Fuji constant. Keep
the BLE and PTP names consistent for this pairing. Read current Wi-Fi
credentials on each handoff; their permanence is not established.

### The working sequence

```text
  Mac / our app                                      Camera
       |                                                |
       |-- Reconnect saved encrypted BLE bond ---------->|
       |-- Refresh Fuji identity; subscribe to state --->|
       |<-- Read SSID and passphrase ---------------------|
       |-- Request picture browsing: 03 00 ------------->|
       |                                                | starts AP
       |<-- AP-state notification: 01 80 -----------------|
       |-- Ask macOS to join that SSID ------------------>| Wi-Fi
       |-- Connect TCP to 192.168.0.1:55740 ------------->|
       |-- Fuji initialization, matching client name --->|
       |-- PTP OpenSession ----------------------------->|
       |-- Read access state; configure gallery mode --->|
       |<================ photo requests ===============>|
```

Here, `03 00` is the little-endian value 3: XApp calls it
`InCameraViewIng`. The AP notification `01 80` is the 16-bit value
`0x8001`, not simply a Boolean byte. An initial `00 80` was observed when
the AP did not start. After readiness, the same value can mean the AP ended.
Interpret it with the current phase.

The Mac helper starts the AP before its effective network join. The inspected
Android XApp flow can submit its OS network request before the AP appears.
We need equivalent results, not identical platform API ordering.

**Example:** After a successful thumbnail command, the camera disconnects.
That does not mean pairing failed. The command deliberately closes its
temporary session. Start another handoff; do not pair again unless the
registration or bond is no longer valid.

**Power rule:** Assume the camera is off until the user says otherwise.
An advertisement alone is not proof that photo import is available; this
camera has advertised while its power switch was off. Remote wake-up is a
separate, unverified product feature.

Evidence: [pairing state and sequence](xapp-protocol.md#pairing-specific-and-reusable-state),
[helper implementation](../tools/fuji-bt-probe/main.swift).

## 3. Connected is not one state

Each successful step opens the possibility of the next step. It does not
prove the next step succeeded.

```text
  BLE ready -> AP ready -> Wi-Fi joined -> TCP connected
                                                |
                                                v
  Photos available <- Gallery setup <- Fuji/PTP session open

  Every arrow can fail or time out independently.
```

| UI state | What we must have observed |
| --- | --- |
| Connecting Bluetooth | Bond reconnect and Fuji identity exchange in progress |
| Starting camera Wi-Fi | Function request accepted; AP-ready still pending |
| Joining camera Wi-Fi | AP-ready received; OS association still pending |
| Connecting photo service | Association complete; TCP connection still pending |
| Opening camera session | TCP connected; Fuji initialization or OpenSession pending |
| Waiting for camera access | Session open; required camera state still pending |
| Reading photo list | Gallery setup passed; list/count work in progress |
| Browsing / downloading | The relevant operation is active, not merely the socket |

**Source:** Our Swift app displays “Opening the camera object store” as soon
as association or a PTP-attempt log line appears. That is too early to name
the failure. The CLI's “PTP/IP handshake succeeded” line is also late: it
appears after its handle-list step, not just after the handshake.

### Three failures that look similar in today's UI

```text
  A. Wi-Fi joined -> TCP connection failed
     No PTP session yet. Do not blame image metadata.

  B. TCP works -> OpenSession works -> access state stays unknown
     Setup is still waiting. This is not an empty-gallery result.

  C. Setup works -> known object count is zero
     Show an empty gallery. No reconnect is required just because it is empty.
```

**Source:** The current access loop has no local elapsed-time deadline.
The helper's 20-second retry window checks before and after a CLI process;
it is not a timer that stops a stuck child at 20 seconds. There is a separate
overall helper timeout. The non-USB list builder currently reports both
unknown count and zero count as errors. These are separate client defects.

**Tested example:** In the September 1 gallery log, nine TCP attempts failed.
The tenth succeeded and the command wrote a 33-item gallery. This shows that
association and PTP readiness can be separated by a delay. It does not
identify which side caused the delay or establish a universal retry count.

**Design:** Use elapsed-time deadlines, cancellation, and one connection
attempt at a time. Record the last completed phase and the exact error.
Do not replay an uncertain command solely because a timer expired.

For example, a proposed log record is more useful than a spinner:

```text
  attempt=42 phase=tcp_connect endpoint=192.168.0.1:55740
  elapsed_ms=5200 outcome=failed error=<original socket error>
  last_completed_phase=wifi_association
```

Keep passwords, bond data, and raw pairing identifiers out of routine logs.
Evidence: [source-level failure boundaries](xapp-protocol.md#connection-states-and-failure-boundaries),
[access polling and empty stores, §324](reverse-engineering-findings.md#324-prototype-access-polling-and-empty-object-handling-are-separate-failures).

## 4. The camera offers objects, not a mounted folder

A camera handle tells a PTP operation which object to use. Treat it like a
temporary address, not a permanent photo ID.

```text
  Current search result        Metadata                 Payloads
  ---------------------        --------------------     ----------------
  handle 27  ----------------> filename, date, size ---> small thumbnail
                               format, dimensions       original bytes

  Our local photo ID  -------> cached metadata and bytes
           |
           +----------------> current verified handle, if connected
```

The useful operations are:

| Need | Operation found or used | Evidence |
| --- | --- | --- |
| Photo metadata | `GetObjectInfo`, `0x1008` | Tested for JPEGs |
| Small preview | `GetThumb`, `0x100A` | Tested; one result was a 640×480 JPEG |
| Original in chunks | `GetPartialObject`, `0x101B` | Tested for full-size JPEGs |
| Camera-side filters | `SetSearchModeAll`, `0x9051` | Source: XApp and firmware paths |
| Actual filtered handles | Read property `D621` | Source: XApp handle-list path |
| Date-group counts | `0x9053` | Source; range caveats below |

A PTP transaction has a command, an optional data phase, and a response.
A thumbnail response is not necessarily delivered in one TCP read. A client
must assemble and validate the message before decoding its image bytes.

**Important prototype limit:** Our non-USB list helper constructs handles
`1..N` from a count. It does not read the actual handle list on that path.
That worked for the tested 33-image store. It is not a general enumeration
algorithm for filters, gaps, or card changes.

### Search is camera state

XApp has date, folder, rating, format, and subject search fields. A date
range is encoded as text such as `20260801-20260831`. Do not interpret this
as proof of UTC semantics or support for every filter on every camera.

**Illustrative example:** After selecting “August JPEGs,” read both the new
date groups and the new handles. Do not combine August counts with an older
unfiltered handle list.

```text
  Search generation 7: all images
       handles [11, 12, 13, 14]       old thumbnail request for 12
                    |
                    | user changes filter
                    v
  Search generation 8: August JPEGs
       handles [21, 22]              old response arrives
                                           |
                              keep with generation 7;
                              do not attach to item 22
```

Date-group replies contain dates and counts, not the handles themselves.
XApp partitions a separate handle list using those counts. Our decoder can
check that the counts agree, but that alone does not prove both replies
describe the same moment on a changing card.

### The date-page trap

One inspected firmware backend applies offset/count to ordered file-path
groups **before** it groups results by date. It does not page whole days.
Its use in our exact live mode remains unverified.

```text
  Illustrative ordered result:
      Sep 1: A B C D       Aug 31: E F G

  offset 0, count 3  ->   Sep 1: 3
  offset 3, count 3  ->   Sep 1: 1     Aug 31: 2
```

Do not treat the first page as the complete Sep 1 set. XApp's inspected
callers instead request offset 0/count 30,000. Also, XApp normalizes count
zero to 30,000, while the traced firmware backend gives raw zero a different
meaning. Neither is a safe “unlimited” contract for our new client.

Also, fewer network requests do not necessarily mean little camera work.
The traced date-group backend requests metadata for each candidate before
forming the date groups. Treat a date summary as potentially expensive;
measure it instead of assuming a constant-time database count.

Evidence: [search, date groups, and D621, §§6–8](reverse-engineering-findings.md#6-native-search-records-and-date-filters),
[date-group work, §339](reverse-engineering-findings.md#339-firmware-date-groups-are-formed-from-per-object-metadata),
[range units, §340](reverse-engineering-findings.md#340-date-group-ranges-select-database-file-path-groups-not-dates),
[current list helper](../lib/fuji.c), [offline search models](../scripts/fuji_search.py).

## 5. Make visible work small and urgent

There are three separate costs:

```text
  Cold first screen = connection setup + index work + visible previews
  Warm first screen = local cache read + image decode
  Selected download = setup if needed + original bytes + local file work
```

More bandwidth does not remove connection setup or thousands of unnecessary
small requests. A good picker reduces work before the first usable screen.

### A lazy grid is only half the solution

The original Swift prototype requested the entire thumbnail batch even though
it created views lazily. The current [Mac gallery](gallery-session.md) and
[iPhone app](iphone.md) calculate which rows intersect the viewport and give
those frames priority in the camera queue. They publish previews as they
arrive. Local rendering also prepares three rows on either side of the screen.
See the [Mac grid benchmark](camera-speed.md#mac-grid-benchmark) for the
separate cost of recycling those views.

```text
  Scroll position       [ visible: 24 photos ]
                         ^ highest thumbnail priority
             [ small nearby prefetch band ]
                         ^ lower priority
  All other photos      metadata/placeholders; no preview request yet

  Camera command queue:  visible -> nearby -> background
  Local decode/cache:    can proceed while the next camera read is pending
```

**Illustrative work estimate, not a speed measurement:** At 40 KiB per
thumbnail, 1,000 previews require about 39 MiB. The first 24 require about
0.94 MiB. If originals average 12 MiB, fetching all 1,000 would require
about 11.7 GiB. Small previews plus selected originals are the right split.

XApp itself has separate main and prefetch thumbnail queues. Its prefetch
capacity is derived from roughly three viewport-sized sets. This is an app
scheduling choice, not a camera page-size requirement. We can use a smaller
prefetch band and measure it.

### Keep the connection long enough to be useful

```text
  Current prototype:
    connect -> all thumbnails -> close -> select -> reconnect -> originals

  Proposed interactive session:
    connect -> visible thumbnails -> scroll / select -> originals -> close
                    |                    |
                    +------ local cache -+
```

A persistent session needs a persistent process or direct library integration.
Keeping the window open cannot keep a CLI session alive after the CLI exits.
Nor is a persistent session just a TCP keepalive option: the app must manage
camera state, idle time, errors, and explicit disconnection.

Use one ordered PTP command executor per camera as the initial design.
Prioritize between transactions; do not interrupt a response halfway through
and send an unrelated request into the same stream. Queue limits and cancellation
should remove stale *pending* preview work. In-flight cancellation needs its
own protocol handling or a deliberate connection close and reset.

**Example:** A user scrolls from the first 24 images to image 400. Drop queued
prefetch for images 25–72. Finish or cancel the current transaction safely,
then serve the new visible range. Do not open ten camera connections to catch up.

Evidence: [thumbnail scheduling, §§269–270](reverse-engineering-findings.md#269-thumbnail-prefetch-admission-and-viewport-sized-queue),
[Swift app](../tools/fuji-gallery-app/main.swift), [CLI lifecycle](../lib/cli.c).

## 6. Cache photo data, not old camera addresses

Your idea of retaining old trip thumbnails is sound. The crucial distinction
is between retaining bytes and claiming that those bytes still represent a
particular object currently on the card.

```text
  Durable local side                     Temporary camera side
  ------------------                     ---------------------
  localPhotoID                            session/search generation
  thumbnail file       <--- verified ---> current handle
  downloaded original                     observed metadata
  last observed metadata                  current membership

  Retain these offline.                   Rebuild or validate on reconnect.
```

**Design:** Give each cached photo an app-owned ID. Use camera identity,
full path if available, capture time, format, dimensions, and size as matching
evidence. They are not a guaranteed unique key. Store the strength and age
of the match. A content hash can identify bytes already downloaded, but it
cannot prove what is currently on the camera without reading comparable data.

### Example: why handle-only selection is unsafe

```text
  Yesterday, card A:   handle 27 -> DSCF3032.JPG -> beach thumbnail
  Today, card B:       handle 27 -> DSCF0007.JPG -> different image

  Saved selection:    localPhotoID=beach-photo
  Unsafe download:    request old handle 27 immediately
  Safe behavior:      reconcile first; download only a verified match
```

The example is hypothetical; handle reuse across a card swap has not been
measured here. It illustrates a guarantee we do not have. Revalidate cached
selections before downloading, including when a new session is created
automatically after thumbnail loading.

### Time windows: useful policy, not an immutable camera contract

Suppose we agree that completed trips receive no new photos. We can use that
as an app policy to avoid repeatedly scanning them. Keep the assumption visible.

```text
  Older trips                  Current trip                   Now
  [retain cached previews]     [refresh more often] ------------>
        |                              |
        +-- manual refresh             +-- reconcile new observations

  Card change or identity doubt -> current membership becomes unverified
                                  cached bytes remain available
```

There are three independent questions:

| Question | Example |
| --- | --- |
| Did a new file appear? | Camera clock was changed; a new shot has an old date. |
| Did an existing file change? | An old photo gets a new rating or protection flag. |
| Is the file still present? | A photo is deleted, or another card is inserted. |

Even a strict “no additions to old trips” rule answers only the first
question. Cache photo bytes for as long as useful, subject to storage limits;
refresh mutable metadata and current membership separately. Provide **Refresh
this trip** and show **Cached — not checked this session** when appropriate.

### Detect card changes conservatively

We have not established a reliable, host-readable SD-card identity token.
The firmware's database `serialNo` field is not proof of one. Its folder
consistency values are weak byte sums, not content hashes; even rearranging
digits in a filename can preserve a sum.

Camera identity plus counts, filenames, and metadata samples can detect some
changes. They cannot prove that two cards are the same. If evidence conflicts,
start a new storage observation generation and rebuild the live mapping.
Keep old cached photos as history. Do not label the old card's photos as
currently downloadable.

Likewise, do not cache an empty result forever unless its search scope and
completeness are known. An empty page or interrupted query is not an empty card.

**Source:** Firmware refresh can insert a minimal database row before full
metadata is available. That does not prove the row is exposed to our mode,
but it is another reason to preserve “unknown” separately from actual zero.

Evidence: [XApp cache-key construction, §269](reverse-engineering-findings.md#269-thumbnail-prefetch-admission-and-viewport-sized-queue),
[database rebuilds, §342](reverse-engineering-findings.md#342-database-identity-checks-can-lead-to-table-rebuilds),
[weak consistency checks, §343](reverse-engineering-findings.md#343-folder-consistency-compares-weak-byte-sums),
[minimal metadata rows, §346](reverse-engineering-findings.md#346-refresh-can-insert-a-minimal-row-before-complete-metadata).

## 7. Downloads need their own completion rule

**Tested:** Standard partial-object reads can retrieve full-size JPEGs from
this camera. **Source:** XApp starts with a 1 MiB chunk policy and can adjust
it using a camera property, within a maximum of 12 MiB minus 32 bytes. That
maximum is not a measured optimum for our Mac or permission to use it blindly.

Start with the tested 1 MiB path. Increase only after measuring throughput,
memory use, error rate, and cancellation delay. Large RAW files and movies
need separate tests: the inspected native code has special parameter handling
at the `0xffffffff` size boundary. The present C download path uses 32-bit
sizes and offsets; do not advertise general large-file support from JPEG tests.

### One file, many transactions

```text
  Illustrative 12 MiB JPEG, 1 MiB requests:

  metadata: expected size = 12 MiB
      |
      v
  offset 0 -> receive chunk -> validate -> write -> offset += received bytes
      ^                                                |
      +---------------- repeat while bytes remain ------+
                                                       |
                                                       v
                                       verify count -> finalize local file
```

Advance by bytes actually received, not bytes requested. A zero-byte result
while bytes remain is not progress. Check the PTP response as well as payload
length, and do not accept more bytes than the remaining file size.

An offset lets us request a part of a file. It does not by itself make
cross-session resume safe. After reconnecting, match the current camera
object to the partial file before reusing its offset; restart if identity
is uncertain.

### Four meanings of done

```text
  Command accepted -> bytes received -> file written -> file finalized
        |                   |                |                |
  not a saved file    not a saved file   can still fail    user-visible
                                                            completion
```

**Design:** Write to a unique partial file in the destination filesystem.
Require the expected byte count and successful protocol/file operations.
Then publish a non-overwriting final filename. Define crash-durability
requirements separately; a rename alone is not a complete durability policy.
Keep partial files distinct from completed Downloads entries.

**Illustrative progress:** For selected files of 12 MiB and 8 MiB, after
saving the first and receiving 2 MiB of the second, byte progress is
`(12 + 2) / (12 + 8) = 70%`. After all bytes arrive, show **Finalizing**
until local file operations succeed. “100% received” is not “saved.”

### Camera transfer flags are not our download ledger

Firmware analysis links some transfer-status writes to reservation queue
operations. A reservation can be accepted before delivery. Some removal paths
return success without finding a record; some queue-state writes do not
propagate their result to the caller.

The internal ring has 1,000 slots with an implied 999 pending-entry capacity
under valid state. That is **not** a proven host download-selection limit,
and our direct JPEG reads have not been shown to require this queue.

Our authoritative answer to “Is this photo downloaded?” must come from our
local file state and verified transfer result, not a camera flag.

### Keep photo browsing non-destructive

Some inspected XApp code can send `DeleteObject` from a zero-size-object
check. Other “clear” routines also contain camera delete commands. This is
not evidence that normal XApp downloads always delete originals, or that our
current CLI does so.

Do not copy these cleanup paths into the browser. Resetting our cache should
change only our cache. An invalid or zero-sized object should produce a
diagnostic, not an automatic deletion. Necessary session/property writes are
different from deleting photos or changing user camera settings.

Evidence: [chunking, §§14–15](reverse-engineering-findings.md#14-partial-image-transfer-caller-and-large-file-parameters),
[receive versus save, §24](reverse-engineering-findings.md#24-receive-completion-precedes-the-final-save-operation),
[reservation behavior, §§349–351](reverse-engineering-findings.md#349-transfer-status-writes-occur-in-reservation-paths-not-proven-receipt-paths),
[delete-path caveat, §§19–20](reverse-engineering-findings.md#19-image-refresh-is-a-fixed-handle-check-with-a-delete-branch).

## 8. A small architecture that fits the protocol

The following is the target design. The first persistent-session version is
now implemented and tested offline. See the [implementation record](gallery-session.md)
for the exact scope and the remaining camera checks. Cross-session photo
reconciliation and filtered pagination are still design work.

```text
  SwiftUI picker
     | reads local items; sends user intent
     v
  Gallery store -----------------------> thumbnail/original files
     | cached metadata, local IDs,
     | selections, verification state
     v
  Camera session coordinator
     +--> BLE setup and state queue
     +--> OS Wi-Fi association
     +--> one ordered PTP executor
                +--> index/search requests
                +--> visible and prefetch thumbnail requests
                +--> selected-original download job

  Every operation carries attempt + session + search generation.
  Every result updates only the matching operation and generation.
```

This structure lets the UI stay responsive while the camera is slow or off.
Decode images and do local file work away from the UI thread. Use bounded
queues so a fast scroll cannot create thousands of obsolete camera requests.

### An end-to-end user story

1. **Open app, camera off.** Show last-known thumbnails and a cached-state
   label. No automatic pairing, wake-up, or Wi-Fi change.
2. **User turns camera on and connects.** Report each connection phase.
   Keep the cached grid visible while the live mapping is checked.
3. **First live screen arrives.** Fetch visible previews first. Mark which
   entries are verified in this session. Sort by validated metadata, not just
   a reversed numeric-handle list.
4. **User scrolls.** Replace stale pending prefetch with work near the viewport.
5. **User selects three photos.** Store local photo IDs, resolve current handles,
   pause speculative prefetch, and download in one session.
6. **Transfer succeeds.** Verify and finalize each local file. Show its location.
7. **User disconnects.** Close the session deliberately. Cached browsing remains
   available. Returning to the prior network is a separate OS operation and
   should report its own result.

No cloud backend is required for this flow. Nor does it require us to expose
every PTP property or reproduce XApp's internal worker structure.

## 9. A bounded path to a better prototype

### Baseline before the persistent-session implementation

This table records the starting point for the build order below. For current
behavior, use the [implementation and test handover](gallery-session.md).

| Capability | Current position |
| --- | --- |
| Saved secure pairing and automatic handoff | Implemented; earlier successful X-T30 III tests |
| JPEG metadata, thumbnails, full downloads | Tested, including a 33-thumbnail batch and two selected originals |
| Cached SwiftUI grid and byte progress | Implemented |
| Session stays open while selecting photos | Not implemented; current commands close after their batch |
| Camera reads driven by scrolling | Not implemented; lazy views still sit above a full thumbnail batch |
| Robust card-change reconciliation | Not established |
| Fully tested filtered pagination | Not established |
| RAW, movies, live view, remote control across models | Not validated by the JPEG workflow |

The existing manifest is published by rename after a batch succeeds, but
thumbnail filenames can be replaced during the batch. Do not call the whole
cache update an atomic snapshot. A generation-specific cache directory plus
an atomic manifest switch would give the new design a clearer boundary.

### Suggested build and test order

| Step | Change | Evidence that it works |
| --- | --- | --- |
| 1 | Honest phases, real deadlines, distinct empty/unknown/error states | Camera-off, unreachable TCP, access wait, empty card, and cancellation each terminate with the correct state |
| 2 | Persistent session owner with explicit disconnect | Browse, select, and download without a second BLE/Wi-Fi setup; then disconnect cleanly |
| 3 | Actual handle results and generation checks | Filtering or reconnecting cannot attach an old response or selection to a new photo |
| 4 | Incremental visible-first thumbnails and local cache publication | The first screen appears before all thumbnails; fast scrolling does not grow work without bound |
| 5 | Storage reconciliation and safe file finalization | Card swap cannot download the wrong selection; failed writes never appear as completed files |
| 6 | Tune with measurements | Compare cold/warm first-screen time, thumbnails fetched, useful bytes per second, and cancellation delay |

These are small camera tests with pass/fail criteria, not another open-ended
reverse-engineering campaign. Firmware inspection is justified only if a
specific observed failure cannot be explained by our own code and logs.

### Keep these out of the first version

Remote shutter/live view, movie capture, camera settings restore, IPTC writes,
firmware update, PC AutoSave, remote wake-up, and device-to-device forwarding.
Relevant code exists for many of them, but a symbol or UUID does not prove
support in this camera mode. None is needed to validate a good JPEG picker.

### Existing commands for the next deliberate camera test

These examples describe existing tools; they were **not run** to write this
guide. Switch the camera on first. Use the same Mac that owns the saved bond.
They change the Mac's Wi-Fi network and save local files.

```sh
# Complete BLE -> Wi-Fi -> PTP workflow, with a bounded gallery batch.
# This takes the first 24 generated handles, not necessarily the newest 24.
build/fuji-bt-probe gallery /private/tmp/fuji-guide-gallery --limit 24 --timeout 180

# Separate session: example handles only. Inspect current metadata first.
build/fuji-bt-probe download 1,4,9 "$HOME/Downloads" --timeout 300
```

Do not run both at once. Do not reuse `1,4,9` from an old cache without
checking the current objects. A new attempt can require a fresh camera
handoff because each command closes its session.

## Evidence and implementation map

Read these only when you need the next level of detail:

| Question | Source |
| --- | --- |
| Which sequence and constants did we use? | [XApp protocol map](xapp-protocol.md) |
| How do I build and run the prototype? | [README](../README.md) |
| Where are BLE and Wi-Fi setup implemented? | [Bluetooth helper](../tools/fuji-bt-probe/main.swift) |
| Where are session setup and image reads implemented? | [Fuji library](../lib/fuji.c), [CLI](../lib/cli.c) |
| Where are UI state, caching, and progress implemented? | [SwiftUI app](../tools/fuji-gallery-app/main.swift) |
| Which packet and queue rules have offline reference tests? | [Search tests](../scripts/test-fuji-search.py), [thumbnail queue tests](../scripts/test-fuji-thumbnail-queue.py) |
| Where is the original static evidence? | [Numbered research findings](reverse-engineering-findings.md) |

Physical-run evidence used here is the local app log pair
`2026-09-01T20-57-23+0800-24095.log` and
`2026-09-01T20-58-02+0800-24359.log`, plus the gallery helper log
`bluetooth-2026-09-01T20-57-03+0800-23991.log`, under
`~/Library/Application Support/FujiGalleryPrototype/probe-logs/`.
The CLI recorded 33 gallery items and two saved originals with exit status
zero. These logs are local and not versioned. They prove those past runs,
not present camera availability or broad model compatibility.

The offline tests validate our reference encoders, decoders, and selected
models. They do not execute the firmware or prove end-to-end camera support.

**Bottom line:** The high-value work is now in the client: a precise session
manager, an incremental photo index, a durable local cache, and verified
downloads. The low-level research is supporting evidence, not a prerequisite
to finishing that product.
