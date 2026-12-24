import AppKit
import Combine
import Darwin
import Foundation

@MainActor
final class GalleryController: ObservableObject {
    @Published var phase: ConnectionPhase = .offline
    @Published var detail = "Switch the camera on, then connect. Cached frames are view-only."
    // The grid reads only the bound range. A single incoming thumbnail never
    // publishes or copies the full array. loaded or phase publishes UI changes.
    private(set) var items: [GalleryItem] = [] { didSet { gridRevision &+= 1 } }
    private(set) var gridRevision = 0
    @Published var selected = Set<String>() { didSet { gridRevision &+= 1 } }
    @Published var objectCount = 0
    @Published var cameraName = "FUJIFILM CAMERA"
    @Published var cameraPTPState: Int?
    @Published var galleryProgress = ""
    @Published var previewProgress = 0.0
    @Published var downloadProgress = 0.0
    @Published var downloadProgressText = ""
    @Published var isConnected = false { didSet { gridRevision &+= 1 } }
    @Published var isBusy = false
    @Published var lastUpdated: Date?
    let isDemo: Bool

    private let supportURL: URL
    // Used only by offline integration tests; the app supplies neither value.
    private let testWorker: URL?
    private let testScenario: String
    private var cacheURL: URL { supportURL.appendingPathComponent("gallery-cache") }
    private var pairingURL: URL { supportURL.appendingPathComponent("pairing.json") }
    var traces: URL { supportURL.appendingPathComponent("Traces") }
    @Published private(set) var hasPairing = false
    @Published private(set) var stage: LinkEvent?
    @Published private(set) var loaded = 0
    @Published private(set) var closing = false { didSet { gridRevision &+= 1 } }
    private var trace: ConnectionTrace?
    private var firstTile = false
    private var demoSources = [(url: URL, orientation: Int)]()
    private var prior = [UInt32: GalleryItem]()
    var connecting: Bool { hasLiveProcess && !isConnected && phase != .error }
    var downloading: Bool { downloadCount > 0 }
    func decodedTile(_ item: GalleryItem) {
        guard isConnected, !firstTile, item.generation == generation else { return }
        firstTile = true
        trace?.mark(.first_tile)
    }

    private var currentProcess: Process?
    private var input: FileHandle?
    private var runToken: UUID?
    private var generation = ""
    private var queue: GalleryWorkQueue?
    private var indexByHandle: [UInt32: Int] = [:]
    private var verified = Set<String>()
    private var scheduleTask: Task<Void, Never>?
    private var demoTask: Task<Void, Never>?
    private var downloadCount = 0 { didSet { gridRevision &+= 1 } }
    private var downloadedCount = 0
    private var currentSize: UInt64 = 0
    private var currentBytes: UInt64 = 0
    private var downloadedBytes: UInt64 = 0
    private var requestSaved = false
    private var requestFailed = false
    private var cachedItems: [GalleryItem] = []
    private var checkpointCount = 0
    private let cacheWriter = DispatchQueue(label: "local.libfuji.cache-writer", qos: .utility)

    var canDownload: Bool { isConnected && !closing && downloadCount == 0 && !selected.isEmpty }
    var selectableCount: Int { isConnected && !closing ? selectable : 0 }
    private var selectable = 0
    var hasLiveProcess: Bool { runToken != nil }

    func pairedIdentifier() -> UUID? {
        struct Pairing: Decodable { let peripheralIdentifier: UUID }
        guard hasPairing, !isDemo, testWorker == nil,
              let data = try? Data(contentsOf: pairingURL) else { return nil }
        return try? JSONDecoder().decode(Pairing.self, from: data).peripheralIdentifier
    }

    init(demo: Bool = CommandLine.arguments.contains("--demo"), storageURL: URL? = nil,
         testWorker: URL? = nil, testScenario: String = "normal") {
        isDemo = demo
        self.testWorker = testWorker; self.testScenario = testScenario
        supportURL = storageURL ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(demo ? "FujiGalleryPrototype-Demo" : "FujiGalleryPrototype")
        signal(SIGPIPE, SIG_IGN)
        do { try FileManager.default.createDirectory(at: cacheURL, withIntermediateDirectories: true) }
        catch { phase = .error; detail = "Cannot create the cache: \(error.localizedDescription)" }
        hasPairing = !demo && FileManager.default.fileExists(atPath: pairingURL.path)
        struct Pairing: Decodable { let cameraName: String }
        if !demo, let data = try? Data(contentsOf: pairingURL),
           let pairing = try? JSONDecoder().decode(Pairing.self, from: data) {
            cameraName = pairing.cameraName.uppercased()
        }
        let manifest = cacheURL.appendingPathComponent("gallery.json")
        if let data = try? Data(contentsOf: manifest),
           let cached = try? JSONDecoder().decode(GalleryManifest.self, from: data) {
            items = cached.items
            objectCount = cached.objectCount
            lastUpdated = (try? manifest.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        }
        loaded = items.count
        if demo {
            cameraName = "X-T30 III"
            detail = "Offline demo. No camera or original-file writes."
            // Optional local preview fixture, never copied into the app bundle.
            if CommandLine.arguments.contains("--cached-demo") {
                let root = supportURL.deletingLastPathComponent().appendingPathComponent("FujiGalleryPrototype/gallery-cache")
                if let data = try? Data(contentsOf: root.appendingPathComponent("gallery.json")),
                   let cache = try? JSONDecoder().decode(GalleryManifest.self, from: data) {
                    demoSources = cache.items.compactMap {
                        let url = root.appendingPathComponent($0.thumbnail).resolvingSymlinksInPath()
                        guard url.path.hasPrefix(root.path + "/"), url.pathExtension.lowercased() == "jpg",
                              FileManager.default.fileExists(atPath: url.path) else { return nil }
                        return (url, $0.orientation ?? 1)
                    }
                }
            }
        }
    }

    func connectAndLoad() {
        guard runToken == nil else { return }
        hasPairing = !isDemo && FileManager.default.fileExists(atPath: pairingURL.path)
        let pair = !isDemo && testWorker == nil && !hasPairing
        trace = ConnectionTrace(directory: traces, mode: isDemo ? .demo : testWorker != nil ? .fixture : pair ? .pair : .reconnect)
        firstTile = false; tcpAttempt = 0; tcpFailure = nil
        stage = .start
        let token = UUID()
        generation = token.uuidString
        let directory = cacheURL.appendingPathComponent("generations/\(generation)")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            trace?.mark(.failed)
            phase = .error; detail = "Cannot prepare session storage: \(error.localizedDescription)"
            return
        }
        closing = false
        runToken = token; isBusy = true; phase = .bluetooth
        selected.removeAll(); verified.removeAll(); queue = nil; cameraPTPState = nil
        downloadCount = 0; downloadProgress = 0; galleryProgress = ""; previewProgress = 0
        detail = isDemo ? "Starting the offline simulation." : pair ? "Looking for your X-T30 III." : "Reconnecting to the paired camera."
        if isDemo {
            demoTask = Task { [weak self] in
                for event: LinkEvent in [.link, .services, .ap_start, .wifi_join, .initialize, .object_list] {
                    guard let self, self.runToken == token, !Task.isCancelled else { return }
                    self.updateStage(event)
                    try? await Task.sleep(nanoseconds: 320_000_000)
                }
                guard let self, self.runToken == token, !Task.isCancelled else { return }
                let count = self.demoSources.isEmpty ? 240 : self.demoSources.count
                self.demoEvent(["event": "ready", "cameraState": 6,
                                "handles": (0..<count).map { 7 + $0 * 3 }], token: token)
            }
            return
        }
        let process = Process(), output = Pipe(), commands = Pipe()
        process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/fuji-bt-probe")
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        process.arguments = ["session", directory.path, downloads.path,
                             "--state", pairingURL.path, "--timeout", "90"]
        if pair { process.arguments?.append("--pair-new") }
        process.environment = ProcessInfo.processInfo.environment.merging(["FRAME_LINK_TRACE_ONLY": "1"]) { _, new in new }
        if let testWorker {
            process.executableURL = testWorker
            process.arguments = [directory.path, supportURL.appendingPathComponent("test-downloads").path, testScenario]
        }
        process.currentDirectoryURL = supportURL
        process.standardInput = commands
        process.standardOutput = output
        process.standardError = output
        do {
            try process.run()
            currentProcess = process; input = commands.fileHandleForWriting
        } catch { stopWithError("Cannot start the helper: \(error.localizedDescription)"); ended(token: token, status: 1); return }
        // A single reader delivers lines and termination in order. No drain/exit race.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var buffer = SessionLineBuffer()
            do {
                var bytes = [UInt8](repeating: 0, count: 16_384)
                while true {
                    // FileHandle.read(upToCount:) can wait to fill a pipe read.
                    // POSIX read returns available bytes, even for one short event.
                    let count = Darwin.read(output.fileHandleForReading.fileDescriptor, &bytes, bytes.count)
                    if count == 0 { break }
                    if count < 0 {
                        if errno == EINTR { continue }
                        throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
                    }
                    let lines = try buffer.append(Data(bytes.prefix(count)))
                    DispatchQueue.main.async { [weak self] in
                        guard let self, self.runToken == token else { return }
                        for line in lines { self.consumeLine(line, token: token) }
                    }
                }
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.runToken == token else { return }
                    self.stopWithError("Cannot read helper output: \(error.localizedDescription)")
                }
            }
            try? output.fileHandleForReading.close()
            process.waitUntilExit()
            let status = process.terminationStatus
            DispatchQueue.main.async { [weak self] in self?.ended(token: token, status: status) }
        }
    }

    func disconnect() {
        guard let token = runToken, !closing else { return }
        if !isConnected || downloading { trace?.mark(.cancel) }
        closing = true; selected.removeAll(); verified.removeAll()
        scheduleTask?.cancel(); demoTask?.cancel()
        detail = "Closing the session. Incomplete originals keep a .partial name."
        if isDemo { ended(token: token, status: 0); return }
        if isConnected, let command = queue?.quit() { send(command, token: token) }
        else { currentProcess?.terminate() }
        // The BLE helper owns and reaps its PTP child. Never start another here.
        try? input?.close(); input = nil
    }

    func canSelect(_ item: GalleryItem) -> Bool {
        isConnected && !closing && verified.contains(item.id) && item.format == 0x3801 && item.size > 0 && item.size < UInt32.max
    }

    func toggle(_ item: GalleryItem) {
        guard canSelect(item), downloadCount == 0 else { return }
        if downloadProgress == 1 { downloadProgress = 0; downloadProgressText = "" }
        if !selected.insert(item.id).inserted { selected.remove(item.id) }
    }

    func selectAll() {
        guard downloadCount == 0 else { return }
        if downloadProgress == 1 { downloadProgress = 0; downloadProgressText = "" }
        let eligible = Set(items.filter(canSelect).map(\.id))
        selected = selected == eligible ? [] : eligible
    }

    private var visibleHandles = Set<UInt32>()
    @Published private(set) var fullPhoto: (handle: UInt32, url: URL)?
    @Published private(set) var detailPhoto: (id: String, image: CGImage)?
    @Published private(set) var fetching: UInt32?
    var pendingOriginal: UInt32? { queue?.pendingOriginal }
    @Published private(set) var focusProgress = 0.0
    private var focusBytes: UInt64 = 0
    private var tcpAttempt = 0
    private var tcpFailure: LinkEvent?

    func focus(_ handle: UInt32?) {
        if handle == nil { detailPhoto = nil }
        guard isConnected else { return }
        queue?.focus = handle
        if handle == nil { queue?.visible = visibleHandles }
        schedule()
    }

    func loadDetail(_ item: GalleryItem) async {
        if detailPhoto?.id != item.id { detailPhoto = nil }
        guard let thumbnail = thumbnailURL(for: item), fullPhoto?.handle != item.handle,
              let image = await DetailPreview(item: item, thumbnail: thumbnail).cached(),
              !Task.isCancelled, fullPhoto?.handle != item.handle else { return }
        detailPhoto = (item.id, image)
        trace?.mark(.detail_hit)
    }

    private func inspectPrefix(_ name: String, bytes: UInt64, command: GalleryCommand) {
        guard bytes > 0, bytes <= 1_048_576, name.hasPrefix(".fuji-"), name.hasSuffix(".partial"),
              !name.contains("/"), !name.utf8.contains(0), let index = indexByHandle[command.handle] else { return }
        let item = items[index]
        let url = cacheURL.appendingPathComponent("generations/\(generation)/\(name)")
        Task { [weak self] in
            let image = await Task.detached(priority: .userInitiated) { () -> CGImage? in
                guard let file = try? FileHandle(forReadingFrom: url) else { return nil }
                defer { try? file.close() }
                guard let prefix = try? file.read(upToCount: Int(bytes)) else { return nil }
                return DetailPreview.embedded(in: prefix, item: item)
            }.value
            guard let self, self.generation == item.generation, self.queue?.active == command,
                  self.queue?.focus == item.handle, self.fullPhoto == nil else { return }
            self.trace?.mark(image == nil ? .embedded_miss : .embedded_hit)
            if let image, self.detailPhoto?.id != item.id { self.detailPhoto = (item.id, image) }
        }
    }

    private func cacheDetail(_ handle: UInt32, original: URL) {
        guard !isDemo, let index = indexByHandle[handle], let thumbnail = thumbnailURL(for: items[index]) else { return }
        DetailPreview(item: items[index], thumbnail: thumbnail).store(original: original)
    }

    func requestOriginal(_ item: GalleryItem) {
        guard !isDemo, canSelect(item), !downloading, queue?.focus == item.handle,
              fullPhoto?.handle != item.handle, fetching != item.handle, pendingOriginal != item.handle else { return }
        objectWillChange.send()
        queue?.pendingOriginal = item.handle
        schedule()
    }

    func cancelPendingOriginal() {
        guard pendingOriginal != nil else { return }
        objectWillChange.send()
        queue?.pendingOriginal = nil
    }

    func setViewport(_ range: Range<Int>) {
        guard isConnected, !closing, range.upperBound <= items.count else { return }
        let handles = Set(items[range].map(\.handle))
        guard handles != visibleHandles else { return }
        visibleHandles = handles
        guard queue?.focus == nil else { return }
        queue?.visible = handles
        schedule()
    }

    func thumbnailURL(for item: GalleryItem) -> URL? {
        guard item.hasPreview, !item.thumbnail.hasPrefix("/"),
              !item.thumbnail.split(separator: "/").contains("..") else { return nil }
        return cacheURL.appendingPathComponent(item.thumbnail)
    }

    func downloadSelection() {
        guard canDownload else { return }
        let chosen = items.filter { selected.contains($0.id) && canSelect($0) }
        guard !chosen.isEmpty else { return }
        downloadedBytes = 0; downloadedCount = 0; downloadCount = chosen.count
        downloadProgress = 0; downloadProgressText = fetching == nil ? "Preparing import…" : "Finishing the HD preview…"
        cancelPendingOriginal()
        queue?.enqueueDownloads(chosen.map(\.handle))
        phase = .downloading
        detail = isDemo ? "Simulating a transfer. No originals are written." : "Downloading selected originals in this session."
        trace?.mark(.download, count: chosen.count)
        schedule()
    }

    private func schedule() {
        guard isConnected, !closing, queue?.active == nil, scheduleTask == nil else { return }
        scheduleTask = Task { [weak self] in
            // Coalesce grid changes in this turn without delaying every camera request.
            await Task.yield()
            guard !Task.isCancelled else { return }
            self?.scheduleTask = nil
            guard let self, !Task.isCancelled, let token = self.runToken,
                  self.isConnected, !self.closing, self.queue?.active == nil else { return }
            guard let command = self.queue?.next() else {
                self.persistCache()
                self.phase = .ready; self.isBusy = false
                if self.objectCount == 0 { self.detail = "The camera returned an empty object list." }
                else if self.downloadedCount == 0 {
                    self.detail = "Session open. Scroll to load more previews. Idle sessions close after 2 minutes."
                }
                return
            }
            if command.kind == .focus {
                self.fetching = command.handle
                self.fullPhoto = nil
                self.focusProgress = 0; self.focusBytes = 0
                self.trace?.mark(.focus_start)
            } else if command.kind == .download {
                self.trace?.mark(self.fullPhoto?.handle == command.handle ? .reuse_start : .original_start)
                self.currentSize = 0; self.currentBytes = 0
                self.phase = .downloading; self.requestSaved = false; self.requestFailed = false
            } else if self.downloadCount == 0 {
                self.phase = .loadingGallery
                self.detail = "Loading visible previews and a small nearby window."
            }
            self.send(command, token: token)
        }
    }

    private func send(_ command: GalleryCommand, token: UUID) {
        if isDemo { simulate(command, token: token); return }
        do {
            guard let input else { throw CocoaError(.fileWriteUnknown) }
            try input.write(contentsOf: Data(command.line.utf8))
        } catch { stopWithError("Cannot send a session command: \(error.localizedDescription)") }
    }

    private func consumeLine(_ line: String, token: UUID) {
        guard runToken == token else { return }
        guard phase != .error else { return }
        if line.hasPrefix("FUJI_EVENT ") {
            do {
                let event = try JSONDecoder().decode(SessionEvent.self, from: Data(line.dropFirst(11).utf8))
                try consume(event)
            } catch { stopWithError("Invalid session event: \(error.localizedDescription)") }
            return
        }
        guard !closing, !isConnected, phase != .error else { return }
        if line.hasPrefix("FUJI_LINK "), let event = LinkEvent(rawValue: String(line.dropFirst("FUJI_LINK ".count))) {
            updateStage(event)
        } else if stage == .tcp_connect, line.hasPrefix("PTP: ") {
            // libpict reports SO_ERROR on asynchronous failures. Synchronous
            // failures without an errno are deliberately left unclassified.
            let reason: LinkEvent
            if line.hasPrefix("PTP: Connection refused") { reason = .tcp_refused }
            else if line.hasPrefix("PTP: select() returned 0 fds") { reason = .tcp_timeout }
            else if line.hasPrefix("PTP: Failed to connect: "), let code = Int32(line.split(separator: " ").last ?? "") {
                switch code {
                case ENETUNREACH, EHOSTUNREACH, ENETDOWN, EHOSTDOWN: reason = .tcp_unreachable
                case EACCES, EPERM: reason = .tcp_denied
                case ETIMEDOUT: reason = .tcp_timeout
                default: reason = .tcp_other
                }
            } else if line == "PTP: Failed to connect to socket" { reason = .tcp_other }
            else { return }
            tcpFailure = reason
            trace?.mark(reason)
        } else if let range = line.range(of: "PHASE "),
                  let step = LinkEvent(rawValue: String(line[range.upperBound...])),
                  [.tcp_connect, .initialize, .session_open, .access_wait, .gallery_setup,
                   .extension_info, .extension_thumb, .folder_index, .date_index, .object_count, .object_list].contains(step) {
            updateStage(step)
        } else if line.hasPrefix("ERROR:") {
            if stage == .tcp_connect {
                switch tcpFailure {
                case .tcp_denied: stopWithError("Check Frame Link’s Local Network access in System Settings.")
                case .tcp_refused: stopWithError("The photo service refused the connection. Return to shooting mode and retry.")
                default: stopWithError("Couldn’t reach the photo service. Return to shooting mode and retry.")
                }
                return
            }
            if line.contains("Timed out") { trace?.mark(.timeout) }
            stopWithError(String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces))
        }
    }

    private func updateStage(_ event: LinkEvent) {
        switch event {
        case .scan: detail = "Leave PAIRING open on your camera."
        case .link: detail = "Keep your camera on and nearby."
        case .services, .refresh: detail = "Checking camera controls."
        case .confirm: detail = "Confirm only if both numbers match."
        case .register: detail = "Finish pairing on the camera."
        case .network_read, .ap_start: phase = .startingWiFi; detail = "Waiting for the camera’s network."
        case .ap_ready, .wifi_join: phase = .joiningWiFi; detail = "Internet access may pause."
        case .ap_rejected, .ap_busy, .ap_retry, .ap_reserved:
            trace?.mark(event)
            detail = event == .ap_busy ? "Camera busy. Retrying once…" : "Checking camera Wi-Fi."
            return
        case .tcp_connect:
            phase = .openingPTP
            tcpAttempt += 1
            detail = "Waiting for the photo service · attempt \(tcpAttempt)"
        case .initialize, .session_open, .access_wait, .gallery_setup, .extension_info, .extension_thumb,
             .folder_index, .date_index, .object_count, .object_list:
            phase = .openingPTP
            detail = event == .access_wait ? "Waiting for camera access." : "Reading the camera roll."
        default: return
        }
        stage = event
        trace?.mark(event)
    }

    private func consume(_ event: SessionEvent) throws {
        if closing { return }
        if event.event == "fatal" {
            if event.message?.contains("deadline exceeded") == true {
                trace?.mark(.timeout)
                if phase == .ready && queue?.active == nil {
                    stopWithError("The camera was idle for 2 minutes. Reconnect to import your photos.")
                    return
                }
            }
            stopWithError(event.message ?? "Camera session failed.")
            return
        }
        if event.event == "ready" {
            guard !isConnected, let handles = event.handles, handles.count <= 100_000,
                  Set(handles).count == handles.count, !handles.contains(0), !handles.contains(UInt32.max) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            visibleHandles.removeAll()
            prior.removeAll()
            // Legacy manifests lack generations. The same handle alone is
            // never sufficient, even for a card with the same number of photos.
            if !isDemo && trace?.modeIsReconnect == true {
                for old in items where old.hasPreview && old.generation != nil && old.format == 0x3801 {
                    prior[old.handle] = old
                }
            }
            queue = GalleryWorkQueue(handles: handles)
            queue?.cached = Set(prior.keys)
            // Always fetch a live first frame. Measure the first warm hit separately.
            if let first = handles.first { queue?.cached.remove(first) }
            items = handles.map { GalleryItem.placeholder(handle: $0, generation: generation) }
            indexByHandle = queue?.positions ?? [:]
            objectCount = handles.count; cameraPTPState = event.cameraState
            loaded = 0; selectable = 0
            cachedItems.removeAll()
            checkpointCount = -1
            isConnected = true; isBusy = false; phase = .loadingGallery
            detail = "Loading visible previews first. Camera order is preserved."
            updatePreviewProgress()
            // Preserve the last cache until a new preview arrives, or emptiness is confirmed.
            if handles.isEmpty { persistCache() }
            trace?.mark(.ready, count: handles.count)
            schedule(); return
        }
        guard let command = queue?.active, event.request == command.request else {
            // Ignore late/duplicate replies. Never apply them to another request.
            return
        }
        switch event.event {
        case "item":
            guard command.kind == .thumb || command.kind == .check, event.handle == command.handle,
                  let index = indexByHandle[command.handle], let filename = event.filename,
                  let size = event.size, let width = event.width, let height = event.height,
                  let format = event.format, let date = event.capturedAt,
                  event.thumbnail == (command.kind == .check ? "" : "\(command.handle).jpg") else { throw CocoaError(.fileReadCorruptFile) }
            var item = items[index]
            item.filename = filename; item.size = size; item.width = width; item.height = height
            item.orientation = event.orientation
            item.format = format; item.capturedAt = date
            if command.kind == .check {
                guard let old = prior.removeValue(forKey: item.handle), old.matches(item),
                      let path = thumbnailURL(for: old), FileManager.default.fileExists(atPath: path.path) else {
                    // Re-issue the normal info + thumb pair on a miss.
                    queue?.finish(request: command.request, success: false)
                    schedule()
                    return
                }
                item.thumbnail = old.thumbnail
                trace?.mark(.warm_preview)
            } else {
                item.thumbnail = "generations/\(generation)/\(command.handle).jpg"
            }
            items[index] = item; verified.insert(item.id)
            cachedItems.append(item)
            queue?.finish(request: command.request, success: true)
            if canSelect(item) { selectable += 1 }
            loaded += 1
            if loaded == 1 { trace?.mark(.first_preview) }
            if loaded == 12 { trace?.mark(.twelve_previews) }
            updatePreviewProgress()
            if cachedItems.count == 1 || cachedItems.count.isMultiple(of: 32) { persistCache() }
            schedule()
        case "focused":
            guard command.kind == .focus, fetching == command.handle, focusProgress == 1,
                  event.code == 0, let name = event.message, name.hasPrefix(".fuji-"),
                  name.hasSuffix(".partial"), !name.contains("/"), !name.utf8.contains(0) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            fullPhoto = (command.handle, cacheURL.appendingPathComponent("generations/\(generation)/\(name)"))
            if let fullPhoto { cacheDetail(command.handle, original: fullPhoto.url) }
            trace?.mark(.focus_ready, count: Int(focusBytes))
        case "progress" where command.kind == .focus:
            guard let bytes = event.bytes, let total = event.total, bytes > 0, bytes <= total,
                  total < UInt32.max else { throw CocoaError(.fileReadCorruptFile) }
            if focusBytes == 0, let name = event.thumbnail, bytes < total {
                inspectPrefix(name, bytes: bytes, command: command)
            }
            focusBytes = total
            focusProgress = Double(bytes) / Double(total)
        case "progress":
            guard command.kind == .download, let bytes = event.bytes, let total = event.total,
                  total > 0, total < UInt32.max, currentSize == 0 || currentSize == total,
                  bytes > currentBytes, bytes <= total else {
                throw CocoaError(.fileReadCorruptFile)
            }
            currentSize = total; currentBytes = bytes
            updateDownloadProgress()
        case "saved":
            guard command.kind == .download, !requestSaved, event.code == 0,
                  currentSize > 0, currentBytes == currentSize else { throw CocoaError(.fileReadCorruptFile) }
            requestSaved = true
            if let path = event.message, !isDemo, fullPhoto?.handle != command.handle {
                let url = URL(fileURLWithPath: path).standardizedFileURL
                if url.deletingLastPathComponent().path == URL.downloadsDirectory.path {
                    cacheDetail(command.handle, original: url)
                }
            }
            trace?.mark(.original_ready, count: Int(currentSize))
            if let index = indexByHandle[command.handle] { selected.remove(items[index].id) }
        case "error":
            if command.kind == .thumb || command.kind == .check {
                if let index = indexByHandle[command.handle] {
                    items[index].previewError = event.message ?? "Preview unavailable in this session."
                }
                queue?.finish(request: command.request, success: false)
                updatePreviewProgress(); schedule()
            } else { requestFailed = true; detail = event.message ?? "This original could not be saved." }
        case "done" where command.kind == .focus:
            fetching = nil
            queue?.finish(request: command.request, success: fullPhoto?.handle == command.handle)
            schedule()
        case "done":
            guard command.kind == .download else { throw CocoaError(.fileReadCorruptFile) }
            guard !requestFailed, requestSaved, event.code == 0 else {
                stopWithError(event.message ?? "Transfer did not publish a complete original."); return
            }
            downloadedBytes += currentSize
            currentBytes = 0
            downloadedCount += 1
            updateDownloadProgress()
            queue?.finish(request: command.request, success: true)
            if downloadedCount == downloadCount {
                downloadCount = 0
                detail = isDemo ? "Simulation complete. No original files were written."
                    : "Saved \(downloadedCount) originals to Downloads. Session remains open."
                trace?.mark(.saved, count: downloadedCount)
            }
            schedule()
        default: throw CocoaError(.fileReadCorruptFile)
        }
    }

    private func updatePreviewProgress() {
        let count = queue?.completed.count ?? 0, failed = queue?.failed.count ?? 0
        previewProgress = objectCount == 0 ? 0 : Double(count) / Double(objectCount)
        galleryProgress = "\(count) / \(objectCount) PREVIEWS" + (failed == 0 ? "" : " / \(failed) UNAVAILABLE")
    }

    private func updateDownloadProgress() {
        let partial = min(0.995, Double(currentBytes) / Double(currentSize))
        downloadProgress = (Double(downloadedCount) + partial) / Double(downloadCount)
        downloadProgressText = "\(downloadedCount)/\(downloadCount) SAVED / " +
            ByteCountFormatter.string(fromByteCount: Int64(downloadedBytes + currentBytes), countStyle: .file)
    }

    private func persistCache() {
        guard queue != nil, checkpointCount != cachedItems.count, !cachedItems.isEmpty || objectCount == 0 else { return }
        checkpointCount = cachedItems.count
        let batch = cachedItems, order = indexByHandle, state = cameraPTPState ?? 0, count = objectCount
        let destination = cacheURL.appendingPathComponent("gallery.json"), token = runToken
        cacheWriter.async { [weak self] in
            do {
                let snapshot = GalleryManifest(cameraState: state, objectCount: count,
                    items: batch.sorted { (order[$0.handle] ?? 0) < (order[$1.handle] ?? 0) })
                let data = try JSONEncoder().encode(snapshot)
                try data.write(to: destination, options: .atomic)
                DispatchQueue.main.async { [weak self] in
                    guard let self, let token, self.generation == token.uuidString else { return }
                    self.lastUpdated = Date()
                }
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.runToken == token else { return }
                    self.stopWithError("Cannot save the thumbnail index: \(error.localizedDescription)")
                }
            }
        }
    }

    private func stopWithError(_ message: String) {
        trace?.mark(.failed)
        phase = .error; detail = message
        isConnected = false; selected.removeAll(); verified.removeAll()
        scheduleTask?.cancel(); demoTask?.cancel()
        currentProcess?.terminate()
        try? input?.close(); input = nil
        if isDemo, let token = runToken { ended(token: token, status: 1) }
    }

    private func ended(token: UUID, status: Int32) {
        guard runToken == token else { return }
        persistCache()
        trace?.mark(status == 0 || closing ? .closed : .failed)
        trace = nil
        hasPairing = !isDemo && FileManager.default.fileExists(atPath: pairingURL.path)
        if queue != nil { items.removeAll { !$0.hasPreview } }
        downloadProgress = 0
        try? input?.close(); input = nil
        currentProcess = nil; runToken = nil; queue = nil
        fullPhoto = nil; detailPhoto = nil; fetching = nil; focusProgress = 0
        // A terminated worker may not have had time to unlink its scratch file.
        let directory = cacheURL.appendingPathComponent("generations/" + generation)
        cacheWriter.async {
            for file in (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
                where file.lastPathComponent.hasPrefix(".fuji-") && file.pathExtension == "partial" {
                try? FileManager.default.removeItem(at: file)
            }
        }
        scheduleTask?.cancel(); scheduleTask = nil
        isConnected = false; isBusy = false; selected.removeAll(); verified.removeAll()
        downloadCount = 0
        scheduleTask?.cancel(); demoTask?.cancel()
        if phase != .error {
            phase = status == 0 || closing ? .offline : .error
            detail = status == 0 || closing ? "Session closed. Cached frames are view-only."
                : "Connection stopped. Check the camera, then try again."
        }
        closing = false
    }

    // Explicit offline demo. The same event decoder and scheduler drive the UI.
    private func demoEvent(_ value: [String: Any], token: UUID) {
        guard let data = try? JSONSerialization.data(withJSONObject: value),
              let json = String(data: data, encoding: .utf8) else { return }
        consumeLine("FUJI_EVENT " + json, token: token)
    }

    private func simulate(_ command: GalleryCommand, token: UUID) {
        demoTask = Task { [weak self] in
            guard let self else { return }
            if command.kind == .thumb {
                try? await Task.sleep(nanoseconds: 95_000_000)
                guard !Task.isCancelled, self.runToken == token else { return }
                let url = self.cacheURL.appendingPathComponent("generations/\(self.generation)/\(command.handle).jpg")
                do {
                    let index = Int((command.handle - 7) / 3)
                    if self.demoSources.indices.contains(index) {
                        try FileManager.default.copyItem(at: self.demoSources[index].url, to: url)
                    } else { try Self.demoJPEG(handle: command.handle).write(to: url) }
                }
                catch { self.stopWithError("Demo image write failed."); return }
                let sourceIndex = Int((command.handle - 7) / 3)
                let orientation = self.demoSources.indices.contains(sourceIndex) ? self.demoSources[sourceIndex].orientation : 1
                self.demoEvent(["orientation": orientation, "event": "item", "request": command.request, "handle": command.handle,
                                "filename": "DEMO_\(command.handle).JPG", "size": 6_000_000,
                                "width": 6240, "height": 4160, "format": 0x3801,
                                "capturedAt": "20260913T120000", "thumbnail": "\(command.handle).jpg"], token: token)
            } else if command.kind == .download {
                for step in 1...20 {
                    try? await Task.sleep(nanoseconds: 100_000_000)
                    guard !Task.isCancelled, self.runToken == token else { return }
                    self.demoEvent(["event": "progress", "request": command.request,
                                    "bytes": step * 300_000, "total": 6_000_000], token: token)
                }
                self.demoEvent(["event": "saved", "request": command.request, "code": 0,
                                "message": "SIMULATED: no original written"], token: token)
                self.demoEvent(["event": "done", "request": command.request, "code": 0], token: token)
            }
        }
    }

    private static func demoJPEG(handle: UInt32) -> Data {
        let image = NSImage(size: NSSize(width: 600, height: 400))
        image.lockFocus()
        NSColor(calibratedHue: CGFloat(handle % 97) / 97, saturation: 0.28, brightness: 0.45, alpha: 1).setFill()
        NSBezierPath(rect: NSRect(x: 0, y: 0, width: 600, height: 400)).fill()
        NSColor(calibratedWhite: 0.8, alpha: 0.85).setFill()
        NSBezierPath(ovalIn: NSRect(x: 370, y: 240, width: 65, height: 65)).fill()
        NSColor(calibratedWhite: 0.1, alpha: 0.8).setFill()
        let ridge = NSBezierPath()
        ridge.move(to: .zero); ridge.line(to: NSPoint(x: 210, y: 270))
        ridge.line(to: NSPoint(x: 400, y: 90)); ridge.line(to: NSPoint(x: 540, y: 210))
        ridge.line(to: NSPoint(x: 600, y: 0)); ridge.close(); ridge.fill()
        ("SIMULATED / \(handle)" as NSString).draw(at: NSPoint(x: 24, y: 24), withAttributes: [
            .font: NSFont.monospacedSystemFont(ofSize: 14, weight: .medium), .foregroundColor: NSColor.white])
        image.unlockFocus()
        guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
              let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.75]) else { return Data() }
        return jpeg
    }
}
