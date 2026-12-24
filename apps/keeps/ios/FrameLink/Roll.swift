import Foundation
import SwiftUI
import OSLog

@MainActor
final class Roll: ObservableObject {
    // SwiftUI retains its ForEach collection. Keep that collection immutable
    // during a session so updating one preview won't copy the entire card.
    @Published private(set) var handles = [UInt32]()
    private var frames = [GalleryItem]()
    private(set) var generation = UUID()
    @Published private(set) var selected = GalleryPicks()
    @Published private(set) var edits = [UInt32: Crop]()
    @Published private(set) var preparing = false
    @Published private(set) var live = false
    @Published private(set) var connecting = false
    @Published private(set) var setupStep: ConnectionStep?
    @Published private(set) var setupError: String?
    @Published private(set) var cacheReady = false
    @Published private(set) var state = "Offline"
    @Published private(set) var loaded = 0
    @Published private(set) var transfer: Double?
    @Published private(set) var bytes: UInt64 = 0
    @Published var message: String?
    @Published var exports: Export?
    struct Export: Identifiable {
        let id = UUID()
        let urls: [URL]
    }
    static let root = URL.cachesDirectory.appending(path: "Roll", directoryHint: .isDirectory)
    private let log = Logger(subsystem: "local.libfuji.FrameLink", category: "session")
    private var trace: ConnectionTrace?
    private var firstTile = false
    private var token = UUID()

    func decodedTile(_ item: GalleryItem) {
        guard live, !firstTile, item.generation == token.uuidString else { return }
        firstTile = true
        trace?.mark(.first_tile)
    }
    private var session: Task<Void, Never>?
    private var watchdog: Task<Void, Never>?
    private var link: CameraLink?
    @Published private(set) var manualNetwork: CameraNetwork?
    func confirmManualJoin() {
        guard manualNetwork != nil, connecting || isReplay else { return }
        manualNetwork = nil
        link?.confirmManualJoin()
    }

    private var tcp: CameraTCP?
    private var queue: GalleryWorkQueue?
    private var gridVisible = Set<UInt32>()
    private var focused: UInt32?
    @Published private(set) var fullPhoto: (id: String, url: URL)?
    @Published private(set) var embedded: (id: String, image: CGImage)?
    @Published private(set) var fetching: UInt32?
    @Published private(set) var focusProgress = 0.0
    var pendingOriginal: UInt32? { queue?.pendingOriginal }

    func displayedDetail(_ item: GalleryItem) {
        if focused == item.handle { trace?.mark(.detail_hit) }
    }

    func requestDetail(_ item: GalleryItem) {
        guard live, !stopRequested, focused == item.handle, eligible(item),
              fullPhoto?.id != item.id, fetching != item.handle, pendingOriginal != item.handle else { return }
        objectWillChange.send()
        queue?.pendingOriginal = item.handle
        wake?.yield()
    }

    func cancelDetail() {
        guard pendingOriginal != nil else { return }
        objectWillChange.send()
        queue?.pendingOriginal = nil
    }

    private var index = [UInt32: Int]()
    private var verified = [UInt32: FrameInfo]()
    private var wake: AsyncStream<Void>.Continuation?
    private var chosen = [UInt32]()
    private var saved = [URL]()
    private var previousBytes: UInt64 = 0
    private var stopRequested = false
    private var cacheCameraID: UUID?
    private var cached = [GalleryItem]()
    private let cache = DispatchQueue(label: "FrameLink.index", qos: .utility)
    private var started = ContinuousClock.now

    init() {
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("--review-wifi") {
            manualNetwork = CameraNetwork(name: "FUJIFILM-X-T30-III-DEMO", password: "example-only")
        }
        #endif
        let url = Self.root.appendingPathComponent("gallery.json")
        Task {
            let (items, positions, order, cameraID) = await Task.detached(priority: .userInitiated) {
                guard let data = try? Data(contentsOf: url),
                      let manifest = try? JSONDecoder().decode(GalleryManifest.self, from: data)
                else { return ([GalleryItem](), [UInt32: Int](), [UInt32](), Optional<UUID>.none) }
                var handles = Set<UInt32>()
                let items = manifest.items.filter { $0.hasPreview && handles.insert($0.handle).inserted }
                    .sorted { $0.capturedAt > $1.capturedAt }
                return (items, Self.positions(items), items.map(\.handle), manifest.cameraID)
            }.value
            if !live && frames.isEmpty {
                cacheCameraID = cameraID
                index = positions; frames = items; handles = order; loaded = items.count
            }
            cacheReady = true
        }
    }

    nonisolated private static func positions(_ items: [GalleryItem]) -> [UInt32: Int] {
        Dictionary(uniqueKeysWithValues: items.enumerated().map { ($1.handle, $0) })
    }

    func position(of handle: UInt32) -> Int? { index[handle] }

    func frame(_ handle: UInt32) -> GalleryItem? {
        guard let i = index[handle], frames.indices.contains(i), frames[i].handle == handle else { return nil }
        return frames[i]
    }

    func clearSelection() {
        guard transfer == nil else { return }
        selected = GalleryPicks()
    }

    var busy: Bool { connecting || live }
    var isReplay: Bool {
        #if targetEnvironment(simulator)
        true
        #else
        false
        #endif
    }

    private func phase(_ text: String) {
        state = text
        let elapsed = started.duration(to: .now).description
        log.info("\(elapsed, privacy: .public) \(text, privacy: .public)")
    }

    private func advance(_ step: ConnectionStep) {
        switch step {
        case .searching, .network, .opening: break
        case .pairing: trace?.mark(.scan)
        case .linking: trace?.mark(.link)
        case .refreshing: trace?.mark(.refresh)
        case .match: trace?.mark(.confirm)
        case .registering: trace?.mark(.register)
        case .reading: trace?.mark(.network_read)
        case .starting: trace?.mark(.ap_start)
        case .join:
            manualNetwork = link?.manualNetwork
            trace?.mark(.wifi_join)
        }
        setupStep = step
        phase(step.rawValue)
    }

    func clearSetupError() {
        if !connecting { setupError = nil }
    }

    func connect() {
        guard !busy, !preparing else { return }
        guard !isReplay else {
            message = "Camera pairing requires a physical iPhone. Browse and share the cached previews here."
            return
        }
        token = UUID()
        started = .now
        firstTile = false
        trace = ConnectionTrace(directory: URL.documentsDirectory.appendingPathComponent("Traces"),
                                mode: CameraLink.hasSavedCamera ? .reconnect : .pair)
        setupError = nil
        advance(.searching)
        connecting = true
        clearSelection()
        stopRequested = false
        saved = []
        let attempt = token
        session = Task { [weak self] in await self?.run(attempt) }
    }

    func apply(_ edit: Crop, to item: GalleryItem) {
        guard frame(item.handle)?.id == item.id, transfer == nil, !preparing else { return }
        edits[item.handle] = edit.isOriginal ? nil : edit
    }

    private func deadline(_ seconds: Int) {
        watchdog?.cancel()
        let attempt = token
        watchdog = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self, self.token == attempt else { return }
            if self.connecting { self.setupError = "Check that your camera is on and nearby." }
            else { self.message = "Timed out during \(self.state.lowercased())." }
            self.trace?.mark(.timeout)
            self.disconnect(force: true)
        }
    }

    private func run(_ attempt: UUID) async {
        guard token == attempt, !Task.isCancelled, let trace else { return }
        defer { if token == attempt { reset() } }
        do {
            let ble = CameraLink(trace: trace) { [weak self] step in
                if self?.token == attempt && self?.connecting == true { self?.advance(step) }
            }
            link = ble
            try await ble.join()
            try Task.checkCancellation()
            advance(.network)
            let until = ContinuousClock.now + .seconds(18)
            while true {
                try Task.checkCancellation()
                trace.mark(.tcp_connect)
                let socket = CameraTCP()
                tcp = socket
                do { try await socket.connect(); break }
                catch {
                    socket.close()
                    guard ContinuousClock.now < until else {
                        #if FRAME_LINK_AUTO_JOIN
                        throw error
                        #else
                        throw CameraFault.invalid("Couldn’t reach your camera. Check Wi-Fi in Settings and allow Local Network access, then reconnect.")
                        #endif
                    }
                    try await Task.sleep(for: .milliseconds(400))
                }
            }
            try Task.checkCancellation()
            guard let tcp else { throw CancellationError() }
            let camera = FujiPTP(tcp)
            advance(.opening)
            deadline(45)
            let handles = try await camera.open(trace: trace)
            try Task.checkCancellation()
            let path = "sessions/\(attempt.uuidString)"
            let directory = Self.root.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let (events, continuation) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
            wake = continuation
            let currentID = CameraLink.pairedID
            let previous = trace.modeIsReconnect && currentID != nil && currentID == cacheCameraID ? frames : []
            let (work, placeholders, reuse) = await Task.detached(priority: .userInitiated) {
                var reuse: [UInt32: GalleryItem] = [:]
                for item in previous where item.generation != nil && item.hasPreview && item.format == 0x3801 {
                    reuse[item.handle] = item
                }
                // The first live preview is always fresh.
                if let first = handles.first { reuse.removeValue(forKey: first) }
                let generation = attempt.uuidString
                return (GalleryWorkQueue(handles: handles),
                        handles.map { GalleryItem.placeholder(handle: $0, generation: generation) }, reuse)
            }.value
            try Task.checkCancellation()
            cacheCameraID = currentID
            var prior = reuse
            queue = work
            index = work.positions
            frames = placeholders
            generation = attempt
            edits.removeAll()
            self.handles = handles
            cached.removeAll(); loaded = 0
            trace.mark(.ready, count: handles.count)
            connecting = false; live = true
            phase("Connected")
            if handles.isEmpty { checkpoint() }
            continuation.yield()
            for await _ in events {
                try Task.checkCancellation()
                if stopRequested { break }
                while !stopRequested, let command = queue?.next() {
                    let handle = command.handle
                    guard let position = index[handle] else { throw CameraFault.invalid("Unknown frame.") }
                    var success = true
                    if command.kind == .thumb {
                        deadline(30)
                        do {
                            let old = prior.removeValue(forKey: handle)
                            let oldURL = old?.url
                            let placeholder = frames[position]
                            let (metadata, jpeg) = try await camera.preview(handle) { metadata in
                                guard let old, let oldURL, old.matches(metadata.applying(to: placeholder)) else { return false }
                                return FileManager.default.fileExists(atPath: oldURL.path)
                            }
                            try Task.checkCancellation()
                            var item = metadata.applying(to: placeholder)
                            if let jpeg {
                                guard jpeg.starts(with: [0xff, 0xd8]) else { throw CameraFault.response(0x100a, 0x2002) }
                                let name = "\(handle).jpg"
                                let url = directory.appendingPathComponent(name)
                                try await Task.detached { try jpeg.write(to: url, options: .atomic) }.value
                                try Task.checkCancellation()
                                item.thumbnail = path + "/" + name
                            } else if let old {
                                item.thumbnail = old.thumbnail
                                trace.mark(.warm_preview)
                            } else { throw CameraFault.invalid("Missing preview.") }
                            verified[handle] = metadata
                            frames[position] = item
                            cached.append(item); loaded += 1
                            if loaded == 1 { trace.mark(.first_preview); phase("First preview") }
                            if loaded == 12 { trace.mark(.twelve_previews) }
                            if loaded == 1 || loaded.isMultiple(of: 32) { checkpoint() }
                        } catch CameraFault.response(let operation, _) where operation == 0x100a || operation == 0x1008 {
                            try Task.checkCancellation()
                            objectWillChange.send()
                            frames[position].previewError = "Unavailable"
                            success = false
                        }
                    } else if command.kind == .focus, let metadata = verified[handle] {
                        deadline(300)
                        let item = frames[position]
                        fullPhoto = nil
                        embedded = nil
                        fetching = handle
                        focusProgress = 0
                        trace.mark(.focus_start)
                        let url = try await camera.download(metadata, into: FileManager.default.temporaryDirectory, forFocus: true, firstChunk: { [weak self] bytes in
                            Task.detached(priority: .userInitiated) { [weak self] in
                                let image = DetailPreview.embedded(in: bytes, item: item)
                                await self?.receiveEmbedded(image, for: item, attempt: attempt)
                            }
                        }) { [weak self] received, size in
                            guard let self, self.token == attempt else { return }
                            self.focusProgress = Double(received) / Double(size)
                        }
                        try Task.checkCancellation()
                        fullPhoto = (item.id, url)
                        fetching = nil
                        trace.mark(.focus_ready, count: (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize)
                        if let thumbnail = item.url {
                            DetailPreview(item: item, thumbnail: thumbnail).store(original: url)
                        }
                    } else if command.kind == .download, let metadata = verified[handle] {
                        deadline(300)
                        let item = frames[position]
                        var reused = false
                        phase("Importing \(saved.count + 1) of \(chosen.count)")
                        let folder = URL.documentsDirectory.appendingPathComponent("Originals")
                        let url = try await camera.download(metadata, into: folder, onSource: { local in
                            reused = local
                            trace.mark(local ? .reuse_start : .original_start)
                        }) { [weak self] received, size in
                            self?.progress(attempt, received, size)
                        }
                        try Task.checkCancellation()
                        trace.mark(.original_ready, count: Int(bytes - previousBytes))
                        if !reused, let thumbnail = item.url {
                            DetailPreview(item: item, thumbnail: thumbnail).store(original: url)
                        }
                        if let edit = edits[handle] {
                            phase("Rendering edit \(saved.count + 1) of \(chosen.count)")
                            let source = EditSource(url: url, orientation: metadata.orientation, padded: false, edit: edit)
                            let copy = try await Task.detached(priority: .userInitiated) {
                                try source.export(to: URL.documentsDirectory.appendingPathComponent("Edits"))
                            }.value
                            try Task.checkCancellation()
                            saved.append(copy)
                        } else {
                            saved.append(url)
                        }
                        previousBytes = bytes
                        selected.remove(handle)
                        transfer = Double(saved.count) / Double(chosen.count)
                        if saved.count == chosen.count {
                            trace.mark(.saved, count: saved.count)
                            phase("Saved to Files")
                            try await Task.sleep(for: .milliseconds(400))
                            exports = Export(urls: saved)
                            transfer = nil
                        }
                    } else {
                        throw CameraFault.invalid("Select the JPEG again after reconnecting.")
                    }
                    queue?.finish(request: command.request, success: success)
                    await Task.yield()
                    try Task.checkCancellation()
                }
                if stopRequested { break }
                checkpoint()
                phase("Connected")
                deadline(120)
            }
            try Task.checkCancellation()
            deadline(5)
            await camera.finish()
        } catch {
            if !Task.isCancelled && attempt == token {
                trace.mark(.failed)
                if connecting { setupError = error.localizedDescription }
                else { message = "\(state) · \(error.localizedDescription)" }
                log.error("Session failed at \(self.state, privacy: .public)")
            }
        }
    }

    private func receiveEmbedded(_ image: CGImage?, for item: GalleryItem, attempt: UUID) {
        guard token == attempt, fetching == item.handle, focused == item.handle else { return }
        trace?.mark(image == nil ? .embedded_miss : .embedded_hit)
        if let image { embedded = (item.id, image) }
    }

    private func progress(_ attempt: UUID, _ received: UInt32, _ size: UInt32) {
        guard token == attempt, transfer != nil else { return }
        bytes = previousBytes + UInt64(received)
        transfer = (Double(saved.count) + min(0.995, Double(received) / Double(size))) / Double(chosen.count)
    }

    private var publishedCount = -1
    private func checkpoint() {
        guard live, cached.count != publishedCount, !cached.isEmpty || frames.isEmpty else { return }
        publishedCount = cached.count
        let snapshot = GalleryManifest(cameraState: 6, objectCount: frames.count, items: cached, cameraID: cacheCameraID)
        let target = Self.root.appendingPathComponent("gallery.json")
        cache.async { [log] in
            do { try JSONEncoder().encode(snapshot).write(to: target, options: .atomic) }
            catch { log.error("Could not save the preview index.") }
        }
    }

    func disconnect(force: Bool = false) {
        guard busy else { return }
        if connecting || transfer != nil { trace?.mark(.cancel) }
        if force || connecting || transfer != nil || fetching != nil {
            session?.cancel()
            reset()
        } else {
            stopRequested = true
            phase("Closing")
            wake?.finish()
        }
    }

    private func reset() {
        trace?.mark(.closed)
        trace = nil
        checkpoint()
        token = UUID()
        watchdog?.cancel(); wake?.finish(); wake = nil
        tcp?.close(); tcp = nil
        manualNetwork = nil
        link?.stop(); link = nil
        if live {
            frames = frames.filter(\.hasPreview)
            index = Self.positions(frames)
            handles = frames.map(\.handle)
        }
        queue = nil; gridVisible.removeAll(); focused = nil
        fullPhoto = nil; embedded = nil; fetching = nil; focusProgress = 0
        selected = GalleryPicks(); verified.removeAll()
        connecting = false; live = false; transfer = nil; publishedCount = -1
        setupStep = nil
        stopRequested = false
        phase("Offline")
    }

    func viewport(_ handles: Set<UInt32>, generation: UUID) {
        guard live, !stopRequested, generation == token, gridVisible != handles else { return }
        gridVisible = handles
        if focused == nil { queue?.visible = handles; wake?.yield() }
    }

    // The full-screen cover and grid have independent appearance lifetimes.
    // Prefer the requested page until the cover closes, then restore the grid.
    func focus(_ handle: UInt32?) {
        guard live, !stopRequested, focused != handle else { return }
        focused = handle
        queue?.focus = handle
        if handle == nil { queue?.visible = gridVisible }
        wake?.yield()
    }

    func eligible(_ item: GalleryItem) -> Bool {
        guard item.hasPreview, !connecting, !stopRequested, transfer == nil else { return false }
        return !live || (verified[item.handle]?.format == 0x3801 && item.generation == token.uuidString)
    }

    func toggle(_ item: GalleryItem) {
        guard eligible(item) else { return }
        selected.toggle(item.handle)
    }

    func action() {
        guard !selected.isEmpty, transfer == nil, !connecting, !stopRequested, !preparing else { return }
        let items = selected.handles.compactMap(frame)
        guard items.count == selected.count, items.allSatisfy(eligible) else { return }
        if !live {
            let sources = items.compactMap { item in
                item.url.map { EditSource(url: $0, orientation: item.orientation, padded: item.letterboxed, edit: edits[item.handle]) }
            }
            preparing = true
            Task {
                defer { preparing = false }
                do {
                    let urls = try await Task.detached(priority: .userInitiated) {
                        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("PreviewEdits")
                        return try sources.map { source in
                            guard FileManager.default.fileExists(atPath: source.url.path) else { throw CocoaError(.fileNoSuchFile) }
                            return try autoreleasepool { try source.export(to: folder) }
                        }
                    }.value
                    guard urls.count == items.count else { throw CocoaError(.fileNoSuchFile) }
                    exports = Export(urls: urls)
                } catch { message = "Couldn’t prepare the previews. \(error.localizedDescription)" }
            }
            return
        }
        cancelDetail()
        cancelDetail()
        chosen = items.map(\.handle)
        saved = []; bytes = 0; previousBytes = 0; transfer = 0
        trace?.mark(.download, count: chosen.count)
        queue?.enqueueDownloads(chosen)
        wake?.yield()
    }
}

extension GalleryItem {
    @MainActor var url: URL? {
        guard hasPreview, !thumbnail.hasPrefix("/"), !thumbnail.split(separator: "/").contains("..") else { return nil }
        return Roll.root.appendingPathComponent(thumbnail)
    }

    var stamp: String {
        let parts = capturedAt.split(separator: "T")
        guard parts.count == 2, parts[0].count == 8, parts[1].count >= 4 else { return "—" }
        return "\(parts[0].suffix(2)).\(parts[0].dropFirst(4).prefix(2)).\(parts[0].prefix(4))   \(parts[1].prefix(2)):\(parts[1].dropFirst(2).prefix(2))"
    }
}

private extension FrameInfo {
    func applying(to placeholder: GalleryItem) -> GalleryItem {
        var item = placeholder
        item.filename = filename
        item.capturedAt = capturedAt
        item.width = width; item.height = height
        item.format = format; item.size = UInt64(size)
        item.storage = storage
        item.orientation = orientation
        return item
    }
}
