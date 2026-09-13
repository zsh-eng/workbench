import AppKit
import Combine
import Darwin
import Foundation

@MainActor
final class GalleryController: ObservableObject {
    @Published var phase: ConnectionPhase = .offline
    @Published var detail = "Switch the camera on, then connect. Cached frames are view-only."
    @Published var items: [GalleryItem] = []
    @Published var selected = Set<String>()
    @Published var objectCount = 0
    @Published var cameraName = "FUJIFILM CAMERA"
    @Published var cameraPTPState: Int?
    @Published var galleryProgress = ""
    @Published var previewProgress = 0.0
    @Published var downloadProgress = 0.0
    @Published var downloadProgressText = ""
    @Published var isConnected = false
    @Published var isBusy = false
    @Published var lastUpdated: Date?
    let isDemo: Bool

    private let supportURL: URL
    // Used only by offline integration tests; the app supplies neither value.
    private let testWorker: URL?
    private let testScenario: String
    private var cacheURL: URL { supportURL.appendingPathComponent("gallery-cache") }
    private var pairingURL: URL {
        Bundle.main.url(forResource: "pairing", withExtension: "json")
            ?? supportURL.appendingPathComponent("pairing.json")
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
    private var downloadCount = 0
    private var downloadedCount = 0
    private var downloadTotal: UInt64 = 0
    private var downloadedBytes: UInt64 = 0
    private var requestSaved = false
    private var requestFailed = false
    private var closing = false
    private var log: FileHandle?
    private var startedAt = Date()
    private var firstPreview = false
    private var cachedItems: [GalleryItem] = []
    private let cacheWriter = DispatchQueue(label: "local.libfuji.cache-writer", qos: .utility)

    var canDownload: Bool { isConnected && !closing && downloadCount == 0 && !selected.isEmpty }
    var selectableCount: Int { items.filter(canSelect).count }
    var hasLiveProcess: Bool { runToken != nil }

    init(demo: Bool = CommandLine.arguments.contains("--demo"), storageURL: URL? = nil,
         testWorker: URL? = nil, testScenario: String = "normal") {
        isDemo = demo
        self.testWorker = testWorker; self.testScenario = testScenario
        supportURL = storageURL ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(demo ? "FujiGalleryPrototype-Demo" : "FujiGalleryPrototype")
        signal(SIGPIPE, SIG_IGN)
        do { try FileManager.default.createDirectory(at: cacheURL, withIntermediateDirectories: true) }
        catch { phase = .error; detail = "Cannot create the cache: \(error.localizedDescription)" }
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
        if demo { cameraName = "SIMULATED CAMERA / NO RADIO"; detail = "Offline demo. No camera or original-file writes." }
    }

    func connectAndLoad() {
        guard runToken == nil else { return }
        guard isDemo || testWorker != nil || FileManager.default.fileExists(atPath: pairingURL.path) else {
            phase = .error
            detail = "No saved pairing. Pair the camera with the CLI, then rebuild the app."
            return
        }
        let token = UUID()
        generation = token.uuidString
        let directory = cacheURL.appendingPathComponent("generations/\(generation)")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let logs = supportURL.appendingPathComponent("session-logs")
            try FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true)
            let url = logs.appendingPathComponent("\(generation).log")
            guard FileManager.default.createFile(atPath: url.path, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
            log = try FileHandle(forWritingTo: url)
        } catch { phase = .error; detail = "Cannot prepare session storage: \(error.localizedDescription)"; return }
        startedAt = Date(); firstPreview = false; closing = false
        runToken = token; isBusy = true; phase = .bluetooth
        selected.removeAll(); verified.removeAll(); queue = nil; cameraPTPState = nil
        downloadCount = 0; downloadProgress = 0; galleryProgress = ""; previewProgress = 0
        detail = isDemo ? "Starting the offline simulation." : "Reconnecting to the paired camera."
        record("start mode=\(isDemo ? "demo" : "camera") generation=\(generation)")
        if isDemo {
            demoTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 600_000_000)
                guard let self, self.runToken == token, !Task.isCancelled else { return }
                self.demoEvent(["event": "ready", "cameraState": 6,
                                "handles": (0..<240).map { 7 + $0 * 3 }], token: token)
            }
            return
        }
        let process = Process(), output = Pipe(), commands = Pipe()
        process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/fuji-bt-probe")
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        process.arguments = ["session", directory.path, downloads.path,
                             "--state", pairingURL.path, "--timeout", "90"]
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

    func setVisible(_ item: GalleryItem, _ visible: Bool) {
        guard item.generation == generation else { return }
        if visible { queue?.visible.insert(item.handle) }
        else { queue?.visible.remove(item.handle) }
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
        downloadTotal = chosen.reduce(0) { $0 + $1.size }
        downloadedBytes = 0; downloadedCount = 0; downloadCount = chosen.count
        downloadProgress = 0; downloadProgressText = "Waiting for the current thumbnail."
        queue?.enqueueDownloads(chosen.map(\.handle))
        phase = .downloading
        detail = isDemo ? "Simulating a transfer. No originals are written." : "Downloading selected originals in this session."
        record("download_selection count=\(chosen.count) bytes=\(downloadTotal)")
        schedule()
    }

    private func schedule() {
        scheduleTask?.cancel()
        guard isConnected, !closing else { return }
        scheduleTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 60_000_000)
            guard let self, !Task.isCancelled, let token = self.runToken,
                  self.isConnected, !self.closing, self.queue?.active == nil else { return }
            guard let command = self.queue?.next() else {
                self.phase = .ready; self.isBusy = false
                if self.objectCount == 0 { self.detail = "The camera returned an empty object list." }
                else if self.downloadedCount == 0 {
                    self.detail = "Session open. Scroll to load more previews. Idle sessions close after 2 minutes."
                }
                return
            }
            if command.kind == .download {
                self.phase = .downloading; self.requestSaved = false; self.requestFailed = false
            } else if self.downloadCount == 0 {
                self.phase = .loadingGallery
                self.detail = "Loading visible previews and a small nearby window."
            }
            self.send(command, token: token)
        }
    }

    private func send(_ command: GalleryCommand, token: UUID) {
        record("command \(command.line.trimmingCharacters(in: .newlines))")
        if isDemo { simulate(command, token: token); return }
        do {
            guard let input else { throw CocoaError(.fileWriteUnknown) }
            try input.write(contentsOf: Data(command.line.utf8))
        } catch { stopWithError("Cannot send a session command: \(error.localizedDescription)") }
    }

    private func consumeLine(_ line: String, token: UUID) {
        guard runToken == token else { return }
        // Do not duplicate BLE credentials in the app log. The helper has its own attempt log.
        if line.hasPrefix("FUJI_EVENT ") {
            record(line)
            do {
                let event = try JSONDecoder().decode(SessionEvent.self, from: Data(line.dropFirst(11).utf8))
                try consume(event)
            } catch { stopWithError("Invalid session event: \(error.localizedDescription)") }
            return
        }
        if line.contains("Attempt log:") || line.contains("PHASE ") { record(line) }
        guard !closing, !isConnected, phase != .error else { return }
        if line.contains("PHASE ") {
            phase = .openingPTP
            let descriptions = [("tcp_connect", "Connecting to the camera photo service."),
                                ("initialize", "Identifying this Mac to the photo service."),
                                ("session_open", "Opening the PTP session."),
                                ("access_wait", "Waiting for camera access (up to 20 seconds)."),
                                ("gallery_setup", "Configuring picture browsing."),
                                ("object_list", "Reading the actual camera object list.")]
            if let match = descriptions.first(where: { line.contains($0.0) }) { detail = match.1 }
        } else if line.contains("ERROR:") {
            stopWithError(line)
        } else if line.contains("Camera WiFi SSID") || line.contains("Launching the camera AP") {
            phase = .startingWiFi; detail = "The camera is starting its private Wi-Fi network."
        } else if line.contains("WiFi is ready") || line.contains("WiFi association attempt") {
            phase = .joiningWiFi; detail = "macOS is joining camera Wi-Fi. Internet access can pause."
        } else if line.contains("macOS is associated") {
            phase = .openingPTP; detail = "Connecting to the camera photo service."
        }
    }

    private func consume(_ event: SessionEvent) throws {
        if event.event == "fatal" { stopWithError(event.message ?? "Camera session failed."); return }
        if closing { return }
        if event.event == "ready" {
            guard !isConnected, let handles = event.handles, handles.count <= 100_000,
                  Set(handles).count == handles.count, !handles.contains(0), !handles.contains(UInt32.max) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            queue = GalleryWorkQueue(handles: handles)
            items = handles.map { GalleryItem.placeholder(handle: $0, generation: generation) }
            indexByHandle = Dictionary(uniqueKeysWithValues: handles.enumerated().map { ($1, $0) })
            objectCount = handles.count; cameraPTPState = event.cameraState
            cachedItems.removeAll()
            isConnected = true; isBusy = false; phase = .loadingGallery
            detail = "Loading visible previews first. Camera order is preserved."
            updatePreviewProgress()
            // Preserve the last cache until a new preview arrives, or emptiness is confirmed.
            if handles.isEmpty { persistCache() }
            record("metric session_ready")
            schedule(); return
        }
        guard let command = queue?.active, event.request == command.request else {
            // Ignore late/duplicate replies. Never apply them to another request.
            record("ignored event with no matching request"); return
        }
        switch event.event {
        case "item":
            guard command.kind == .thumb, event.handle == command.handle,
                  let index = indexByHandle[command.handle], let filename = event.filename,
                  let size = event.size, let width = event.width, let height = event.height,
                  let format = event.format, let date = event.capturedAt,
                  event.thumbnail == "\(command.handle).jpg" else { throw CocoaError(.fileReadCorruptFile) }
            var item = items[index]
            item.filename = filename; item.size = size; item.width = width; item.height = height
            item.format = format; item.capturedAt = date
            item.thumbnail = "generations/\(generation)/\(command.handle).jpg"
            items[index] = item; verified.insert(item.id)
            cachedItems.append(item)
            queue?.finish(request: command.request, success: true)
            if !firstPreview { firstPreview = true; record("metric first_preview") }
            updatePreviewProgress(); persistCache(); schedule()
        case "progress":
            guard command.kind == .download, let bytes = event.bytes, let total = event.total,
                  let index = indexByHandle[command.handle], total == items[index].size, bytes <= total else {
                throw CocoaError(.fileReadCorruptFile)
            }
            updateDownloadProgress(bytes: downloadedBytes + bytes)
        case "saved":
            guard command.kind == .download, !requestSaved, event.code == 0 else { throw CocoaError(.fileReadCorruptFile) }
            requestSaved = true
            if let index = indexByHandle[command.handle] { selected.remove(items[index].id) }
        case "error":
            if command.kind == .thumb {
                if let index = indexByHandle[command.handle] {
                    items[index].previewError = event.message ?? "Preview unavailable in this session."
                }
                queue?.finish(request: command.request, success: false)
                updatePreviewProgress(); schedule()
            } else { requestFailed = true; detail = event.message ?? "This original could not be saved." }
        case "done":
            guard command.kind == .download else { throw CocoaError(.fileReadCorruptFile) }
            guard !requestFailed, requestSaved, event.code == 0 else {
                stopWithError(event.message ?? "Transfer did not publish a complete original."); return
            }
            if let index = indexByHandle[command.handle] { downloadedBytes += items[index].size }
            downloadedCount += 1
            updateDownloadProgress(bytes: downloadedBytes)
            queue?.finish(request: command.request, success: true)
            if downloadedCount == downloadCount {
                downloadCount = 0
                detail = isDemo ? "Simulation complete. No original files were written."
                    : "Saved \(downloadedCount) originals to Downloads. Session remains open."
                record("metric selection_saved count=\(downloadedCount)")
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

    private func updateDownloadProgress(bytes: UInt64) {
        let fraction = downloadTotal == 0 ? 0 : Double(bytes) / Double(downloadTotal)
        // 100% means all files were published, not just that the final bytes arrived.
        downloadProgress = min(max(downloadProgress, fraction), downloadedCount == downloadCount ? 1 : 0.995)
        downloadProgressText = "\(Int(downloadProgress * 100))% / " +
            ByteCountFormatter.string(fromByteCount: Int64(min(bytes, downloadTotal)), countStyle: .file)
    }

    private func persistCache() {
        let snapshot = GalleryManifest(cameraState: cameraPTPState ?? 0, objectCount: objectCount,
                                       items: cachedItems.sorted { (indexByHandle[$0.handle] ?? 0) < (indexByHandle[$1.handle] ?? 0) })
        let destination = cacheURL.appendingPathComponent("gallery.json"), token = runToken
        cacheWriter.async { [weak self] in
            do {
                let data = try JSONEncoder().encode(snapshot)
                try data.write(to: destination, options: .atomic)
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.runToken == token else { return }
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

    private func record(_ text: String) {
        let line = String(format: "+%.3fs ", Date().timeIntervalSince(startedAt)) + text + "\n"
        try? log?.write(contentsOf: Data(line.utf8))
    }

    private func stopWithError(_ message: String) {
        record("stopped: \(message)")
        phase = .error; detail = message
        isConnected = false; selected.removeAll(); verified.removeAll()
        scheduleTask?.cancel(); demoTask?.cancel()
        currentProcess?.terminate()
        try? input?.close(); input = nil
        if isDemo, let token = runToken { ended(token: token, status: 1) }
    }

    private func ended(token: UUID, status: Int32) {
        guard runToken == token else { return }
        record("metric session_end status=\(status)")
        try? log?.close(); log = nil
        try? input?.close(); input = nil
        currentProcess = nil; runToken = nil; queue = nil
        isConnected = false; isBusy = false; selected.removeAll(); verified.removeAll()
        downloadCount = 0
        scheduleTask?.cancel(); demoTask?.cancel()
        if phase != .error {
            phase = status == 0 || closing ? .offline : .error
            detail = status == 0 || closing ? "Session closed. Cached frames are view-only."
                : "Helper stopped (\(status)). Check session and Bluetooth attempt logs."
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
                try? await Task.sleep(nanoseconds: 220_000_000)
                guard !Task.isCancelled, self.runToken == token else { return }
                let url = self.cacheURL.appendingPathComponent("generations/\(self.generation)/\(command.handle).jpg")
                do { try Self.demoJPEG(handle: command.handle).write(to: url) }
                catch { self.stopWithError("Demo image write failed."); return }
                self.demoEvent(["event": "item", "request": command.request, "handle": command.handle,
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
