import AppKit
import Foundation
import SwiftUI

private struct GalleryManifest: Decodable {
    let cameraState: Int
    let objectCount: Int
    let items: [GalleryItem]
}

private struct PairingSummary: Decodable {
    let cameraName: String
}

private struct GalleryItem: Decodable, Identifiable, Hashable {
    let handle: UInt32
    let filename: String
    let size: UInt64
    let width: UInt32
    let height: UInt32
    let format: UInt16
    let capturedAt: String
    let thumbnail: String

    var id: UInt32 { handle }
}

private enum ConnectionPhase: Int, CaseIterable {
    case offline
    case bluetooth
    case startingWiFi
    case joiningWiFi
    case openingPTP
    case loadingGallery
    case ready
    case downloading
    case error

    var code: String {
        switch self {
        case .offline: return "STANDBY"
        case .bluetooth: return "BLE LINK"
        case .startingWiFi: return "AP START"
        case .joiningWiFi: return "WIFI LINK"
        case .openingPTP: return "PTP/IP"
        case .loadingGallery: return "INDEXING"
        case .ready: return "CACHE READY"
        case .downloading: return "TRANSFER"
        case .error: return "FAULT"
        }
    }

    var title: String {
        switch self {
        case .offline: return "Camera offline"
        case .bluetooth: return "Connecting by Bluetooth"
        case .startingWiFi: return "Starting camera Wi-Fi"
        case .joiningWiFi: return "Joining camera Wi-Fi"
        case .openingPTP: return "Opening camera session"
        case .loadingGallery: return "Loading thumbnails"
        case .ready: return "Cached camera roll ready"
        case .downloading: return "Downloading originals"
        case .error: return "Connection stopped"
        }
    }

    var progressIndex: Int? {
        switch self {
        case .bluetooth: return 0
        case .startingWiFi: return 1
        case .joiningWiFi: return 2
        case .openingPTP: return 3
        case .loadingGallery: return 4
        case .ready: return 5
        default: return nil
        }
    }
}

@MainActor
private final class GalleryController: ObservableObject {
    @Published var phase: ConnectionPhase = .offline
    @Published var detail = "Switch the camera on, then connect."
    @Published var items: [GalleryItem] = []
    @Published var selected = Set<UInt32>()
    @Published var objectCount = 0
    @Published var cameraName = "FUJIFILM CAMERA"
    @Published var cameraPTPState: Int?
    @Published var galleryProgress = ""
    @Published var downloadProgress = 0.0
    @Published var downloadProgressText = ""
    @Published var isBusy = false
    @Published var lastUpdated: Date?

    private let fileManager = FileManager.default
    private var currentProcess: Process?
    private var outputBuffer = ""
    private var downloadSizes: [UInt64] = []
    private var currentDownloadIndex = 0

    private lazy var supportURL: URL = {
        let root = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return root.appendingPathComponent("FujiGalleryPrototype", isDirectory: true)
    }()

    private var cacheURL: URL {
        supportURL.appendingPathComponent("gallery-cache", isDirectory: true)
    }

    private var pairingURL: URL {
        Bundle.main.url(forResource: "pairing", withExtension: "json")
            ?? supportURL.appendingPathComponent("pairing.json")
    }

    init() {
        prepareStorage()
        loadPairingSummary()
        loadCachedGallery()
    }

    func connectAndLoad() {
        guard !isBusy else { return }
        guard fileManager.fileExists(atPath: pairingURL.path) else {
            phase = .error
            detail = "No paired-camera state is installed. Build the app after pairing the camera."
            return
        }
        phase = .bluetooth
        detail = "Reconnecting to the camera saved on this Mac."
        galleryProgress = ""
        isBusy = true
        runHelper(
            arguments: [
                "gallery", cacheURL.path,
                "--limit", "0",
                "--state", pairingURL.path,
                "--timeout", "180",
            ],
            operation: "gallery"
        ) { [weak self] succeeded in
            guard let self else { return }
            self.isBusy = false
            if succeeded {
                self.loadCachedGallery()
                self.phase = .ready
                self.detail = "Camera session closed. Select frames; downloading reconnects to the camera."
            } else if self.phase != .error {
                self.phase = .error
                self.detail = "The camera workflow did not complete. Check that the camera is on."
            }
        }
    }

    func downloadSelection() {
        guard !isBusy, !selected.isEmpty else { return }
        let selectedItems = items.filter { selected.contains($0.handle) }.sorted { $0.handle < $1.handle }
        let handles = selectedItems.map(\.handle).map(String.init).joined(separator: ",")
        let downloads = fileManager.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let count = selected.count
        downloadSizes = selectedItems.map(\.size)
        currentDownloadIndex = 0
        downloadProgress = 0
        downloadProgressText = "0%"
        phase = .downloading
        detail = "Starting a new camera session for \(count) original\(count == 1 ? "" : "s")."
        galleryProgress = "0 / \(count)"
        isBusy = true
        runHelper(
            arguments: [
                "download", handles, downloads.path,
                "--state", pairingURL.path,
                "--timeout", "300",
            ],
            operation: "download"
        ) { [weak self] succeeded in
            guard let self else { return }
            self.isBusy = false
            if succeeded {
                self.phase = .ready
                self.detail = "Downloaded \(count) original\(count == 1 ? "" : "s") to Downloads. Camera session closed."
                self.galleryProgress = ""
                self.downloadProgress = 1
                self.downloadProgressText = "100%"
                self.selected.removeAll()
            } else if self.phase != .error {
                self.phase = .error
                self.detail = "The original-file transfer did not complete."
            }
        }
    }

    func toggle(_ handle: UInt32) {
        if selected.contains(handle) {
            selected.remove(handle)
        } else {
            selected.insert(handle)
        }
    }

    func selectAll() {
        if selected.count == items.count {
            selected.removeAll()
        } else {
            selected = Set(items.map(\.handle))
        }
    }

    func thumbnailURL(for item: GalleryItem) -> URL {
        cacheURL.appendingPathComponent(item.thumbnail)
    }

    private func prepareStorage() {
        do {
            try fileManager.createDirectory(at: supportURL, withIntermediateDirectories: true)
            try fileManager.createDirectory(at: cacheURL, withIntermediateDirectories: true)
        } catch {
            phase = .error
            detail = "Could not prepare app storage: \(error.localizedDescription)"
        }
    }

    private func loadCachedGallery() {
        let manifestURL = cacheURL.appendingPathComponent("gallery.json")
        guard let data = try? Data(contentsOf: manifestURL),
              let manifest = try? JSONDecoder().decode(GalleryManifest.self, from: data) else {
            return
        }
        items = Array(manifest.items.reversed())
        objectCount = manifest.objectCount
        cameraPTPState = manifest.cameraState
        selected = selected.intersection(Set(items.map(\.handle)))
        lastUpdated = (try? manifestURL.resourceValues(forKeys: [.contentModificationDateKey]))?
            .contentModificationDate
    }

    private func loadPairingSummary() {
        guard let data = try? Data(contentsOf: pairingURL),
              let pairing = try? JSONDecoder().decode(PairingSummary.self, from: data) else {
            return
        }
        cameraName = pairing.cameraName.uppercased()
    }

    private func runHelper(
        arguments: [String],
        operation: String,
        completion: @escaping (Bool) -> Void
    ) {
        let helperURL = Bundle.main.bundleURL
            .appendingPathComponent("Contents/Helpers/fuji-bt-probe")
        guard fileManager.isExecutableFile(atPath: helperURL.path) else {
            phase = .error
            detail = "The camera helper is missing from the app bundle."
            isBusy = false
            completion(false)
            return
        }

        let process = Process()
        let pipe = Pipe()
        process.executableURL = helperURL
        process.arguments = arguments
        process.currentDirectoryURL = supportURL
        process.standardOutput = pipe
        process.standardError = pipe
        outputBuffer = ""
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor in
                self?.consume(text, operation: operation)
            }
        }
        process.terminationHandler = { [weak self] finished in
            pipe.fileHandleForReading.readabilityHandler = nil
            let tailData = pipe.fileHandleForReading.readDataToEndOfFile()
            let tail = String(data: tailData, encoding: .utf8) ?? ""
            let success = finished.terminationStatus == 0
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                guard let self else { return }
                self.consume(tail + "\n", operation: operation)
                self.currentProcess = nil
                completion(success)
            }
        }
        do {
            currentProcess = process
            try process.run()
        } catch {
            pipe.fileHandleForReading.readabilityHandler = nil
            currentProcess = nil
            phase = .error
            detail = "Could not start the camera helper: \(error.localizedDescription)"
            isBusy = false
            completion(false)
        }
    }

    private func consume(_ text: String, operation: String) {
        outputBuffer += text
        let lines = outputBuffer.split(separator: "\n", omittingEmptySubsequences: false)
        outputBuffer = String(lines.last ?? "")
        for line in lines.dropLast() {
            consumeLine(String(line), operation: operation)
        }
    }

    private func consumeLine(_ line: String, operation: String) {
        guard !line.isEmpty else { return }
        if line.contains("PHASE ") {
            phase = .openingPTP
            if line.contains("tcp_connect") { detail = "Connecting to the camera photo service." }
            else if line.contains("initialize") { detail = "Identifying this Mac to the photo service." }
            else if line.contains("session_open") { detail = "Opening the PTP session." }
            else if line.contains("access_wait") { detail = "Waiting for camera access (up to 20 seconds)." }
            else if line.contains("gallery_setup") { detail = "Configuring picture browsing." }
            else if line.contains("object_list") { detail = "Reading the object list." }
        } else if line.contains("ERROR:") || line.contains("failed after PTP/IP started") || line.contains("\"event\":\"fatal\"") {
            phase = .error
            detail = line.replacingOccurrences(of: "ERROR: ", with: "")
        } else if line.contains("Reconnecting to saved camera") || line.contains("BLE connection established") {
            phase = .bluetooth
            detail = "Refreshing the saved Fujifilm app session."
        } else if line.contains("Camera WiFi SSID") || line.contains("Launching the camera AP") {
            phase = .startingWiFi
            detail = "The camera is creating its private picture-import network."
        } else if line.contains("WiFi is ready") || line.contains("WiFi association attempt") {
            phase = .joiningWiFi
            detail = "macOS is joining the camera network. Internet access can pause."
        } else if line.contains("macOS is associated") || line.contains("PTP ") && line.contains("attempt") {
            phase = .openingPTP
            detail = "Connecting to the camera photo service."
        } else if line.contains("PTP/IP handshake succeeded") {
            phase = operation == "download" ? .downloading : .loadingGallery
            detail = operation == "download"
                ? "The camera is sending selected full-size files."
                : "Reading object metadata and thumbnails."
        } else if line.hasPrefix("Gallery item ") {
            phase = .loadingGallery
            galleryProgress = line
        } else if line.hasPrefix("Downloading selected item ") {
            phase = .downloading
            galleryProgress = line.replacingOccurrences(of: "Downloading selected item ", with: "")
                .replacingOccurrences(of: ".", with: "")
            let fraction = galleryProgress.split(separator: "/")
            if let itemNumber = fraction.first.flatMap({ Int($0) }), itemNumber > 0 {
                currentDownloadIndex = min(itemNumber - 1, max(downloadSizes.count - 1, 0))
            }
        } else if line.hasPrefix("Downloaded ") {
            let fields = line.split(separator: " ")
            let fraction = fields.count > 1 ? fields[1].split(separator: "/") : []
            if fraction.count == 2,
               let currentBytes = UInt64(fraction[0]),
               let fileBytes = UInt64(fraction[1]) {
                updateDownloadProgress(currentBytes: currentBytes, fileBytes: fileBytes)
            }
        }
    }

    private func updateDownloadProgress(currentBytes: UInt64, fileBytes: UInt64) {
        let completedBefore = downloadSizes.prefix(currentDownloadIndex).reduce(UInt64(0), +)
        let total = downloadSizes.reduce(UInt64(0), +)
        guard total > 0 else { return }
        let currentExpected = downloadSizes.indices.contains(currentDownloadIndex)
            ? downloadSizes[currentDownloadIndex]
            : fileBytes
        let completed = completedBefore + min(currentBytes, currentExpected)
        downloadProgress = min(Double(completed) / Double(total), 1)
        let formatter = ByteCountFormatter()
        formatter.countStyle = .file
        downloadProgressText = "\(Int(downloadProgress * 100))%  " +
            "\(formatter.string(fromByteCount: Int64(completed))) / " +
            formatter.string(fromByteCount: Int64(total))
    }
}

private enum Palette {
    static let body = Color(red: 0.055, green: 0.059, blue: 0.061)
    static let panel = Color(red: 0.083, green: 0.087, blue: 0.089)
    static let raised = Color(red: 0.115, green: 0.119, blue: 0.120)
    static let line = Color.white.opacity(0.15)
    static let ink = Color(red: 0.91, green: 0.90, blue: 0.86)
    static let muted = Color(red: 0.52, green: 0.53, blue: 0.52)
    static let signal = Color(red: 0.96, green: 0.32, blue: 0.13)
}

private struct ContentView: View {
    @StateObject private var controller = GalleryController()

    var body: some View {
        HStack(spacing: 0) {
            statusRail
                .frame(width: 274)
            Rectangle()
                .fill(Palette.line)
                .frame(width: 1)
            galleryPanel
        }
        .background(Palette.body)
        .foregroundStyle(Palette.ink)
        .frame(minWidth: 980, minHeight: 640)
    }

    private var statusRail: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 9) {
                Image(systemName: "camera.aperture")
                    .font(.system(size: 20, weight: .medium))
                VStack(alignment: .leading, spacing: 1) {
                    Text("FRAME / LINK")
                        .font(.system(size: 13, weight: .bold, design: .monospaced))
                    Text("FUJIFILM PTP PROTOTYPE")
                        .font(.system(size: 8, weight: .medium, design: .monospaced))
                        .foregroundStyle(Palette.muted)
                        .tracking(1.2)
                }
            }
            .padding(.horizontal, 24)
            .frame(height: 76)

            Rectangle().fill(Palette.line).frame(height: 1)

            VStack(alignment: .leading, spacing: 16) {
                Text("CURRENT STATE")
                    .railLabel()
                HStack(alignment: .top, spacing: 11) {
                    Rectangle()
                        .fill(controller.phase == .error ? Palette.signal : Palette.ink)
                        .frame(width: 7, height: 7)
                        .padding(.top, 5)
                    VStack(alignment: .leading, spacing: 5) {
                        Text(controller.phase.code)
                            .font(.system(size: 17, weight: .bold, design: .monospaced))
                        Text(controller.phase.title)
                            .font(.system(size: 11, weight: .medium, design: .monospaced))
                            .foregroundStyle(Palette.muted)
                    }
                }
                Text(controller.detail)
                    .font(.system(size: 11, weight: .regular, design: .monospaced))
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .lineSpacing(3)
                HStack {
                    Text(controller.cameraName)
                    Spacer()
                    Text(controller.cameraPTPState.map { "PTP S\($0)" } ?? "PTP --")
                }
                .font(.system(size: 8, weight: .bold, design: .monospaced))
                .foregroundStyle(Palette.ink.opacity(0.65))
            }
            .padding(24)

            Rectangle().fill(Palette.line).frame(height: 1)

            VStack(alignment: .leading, spacing: 15) {
                Text("SIGNAL PATH")
                    .railLabel()
                ForEach(Array(["BLE", "CAM AP", "MAC WIFI", "PTP/IP", "THUMBNAILS", "READY"].enumerated()), id: \.offset) { index, label in
                    HStack(spacing: 10) {
                        Rectangle()
                            .fill(stepColor(index))
                            .frame(width: 5, height: 5)
                        Text(String(format: "%02d", index + 1))
                            .foregroundStyle(Palette.muted)
                        Text(label)
                            .foregroundStyle(stepColor(index))
                        Spacer()
                    }
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                }
            }
            .padding(24)

            Spacer(minLength: 12)

            VStack(alignment: .leading, spacing: 10) {
                Button(action: controller.connectAndLoad) {
                    HStack {
                        Text(controller.items.isEmpty ? "CONNECT CAMERA" : "REFRESH CAMERA")
                        Spacer()
                        Image(systemName: "arrow.right")
                    }
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .padding(.horizontal, 14)
                    .frame(height: 42)
                    .background(Palette.ink)
                    .foregroundStyle(Palette.body)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(controller.isBusy)
                .opacity(controller.isBusy ? 0.45 : 1)

                Text("CAMERA MUST BE ON")
                    .font(.system(size: 8, weight: .bold, design: .monospaced))
                    .foregroundStyle(Palette.signal)
                    .tracking(1.4)
            }
            .padding(24)
        }
        .background(Palette.panel)
    }

    private var galleryPanel: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("CAMERA ROLL")
                        .font(.system(size: 23, weight: .bold, design: .monospaced))
                    Text(gallerySubtitle)
                        .font(.system(size: 9, weight: .medium, design: .monospaced))
                        .foregroundStyle(Palette.muted)
                        .tracking(0.8)
                }
                Spacer()
                if !controller.items.isEmpty {
                    Button(controller.selected.count == controller.items.count ? "CLEAR ALL" : "SELECT ALL") {
                        controller.selectAll()
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .foregroundStyle(Palette.ink)
                }
            }
            .padding(.horizontal, 26)
            .frame(height: 76)
            .background(Palette.panel)

            Rectangle().fill(Palette.line).frame(height: 1)

            if controller.items.isEmpty {
                emptyState
            } else {
                ScrollView {
                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: 178, maximum: 240), spacing: 1)],
                        spacing: 1
                    ) {
                        ForEach(controller.items) { item in
                            thumbnailCard(item)
                        }
                    }
                    .padding(1)
                }
                .background(Palette.line)
            }

            Rectangle().fill(Palette.line).frame(height: 1)
            downloadBar
        }
    }

    private var emptyState: some View {
        VStack(spacing: 17) {
            ZStack {
                Rectangle()
                    .stroke(Palette.line, lineWidth: 1)
                    .frame(width: 118, height: 82)
                Circle()
                    .stroke(Palette.ink.opacity(0.7), lineWidth: 1)
                    .frame(width: 46, height: 46)
                Circle()
                    .fill(Palette.signal)
                    .frame(width: 6, height: 6)
                    .offset(x: 46, y: -27)
            }
            Text("NO CAMERA INDEX")
                .font(.system(size: 13, weight: .bold, design: .monospaced))
            Text("Switch the camera on and connect to load its thumbnail roll.")
                .font(.system(size: 10, design: .monospaced))
                .foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.body)
    }

    private func thumbnailCard(_ item: GalleryItem) -> some View {
        let isSelected = controller.selected.contains(item.handle)
        return VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .topTrailing) {
                if let image = NSImage(contentsOf: controller.thumbnailURL(for: item)) {
                    Image(nsImage: image)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(maxWidth: .infinity)
                        .aspectRatio(3 / 2, contentMode: .fit)
                        .clipped()
                } else {
                    Rectangle()
                        .fill(Palette.raised)
                        .aspectRatio(3 / 2, contentMode: .fit)
                        .overlay(Image(systemName: "photo").foregroundStyle(Palette.muted))
                }
                ZStack {
                    Rectangle()
                        .fill(isSelected ? Palette.signal : Palette.body.opacity(0.75))
                    Rectangle()
                        .stroke(isSelected ? Palette.signal : Palette.ink.opacity(0.7), lineWidth: 1)
                    if isSelected {
                        Image(systemName: "checkmark")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: 24, height: 24)
                .padding(8)
            }

            VStack(alignment: .leading, spacing: 5) {
                Text(item.filename)
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .lineLimit(1)
                HStack {
                    Text("#\(item.handle)")
                    Spacer()
                    Text("\(item.width)×\(item.height)")
                }
                .font(.system(size: 8, weight: .medium, design: .monospaced))
                .foregroundStyle(Palette.muted)
            }
            .padding(10)
        }
        .background(Palette.panel)
        .overlay(Rectangle().stroke(isSelected ? Palette.signal : Color.clear, lineWidth: 2))
        .contentShape(Rectangle())
        .onTapGesture { controller.toggle(item.handle) }
    }

    private var downloadBar: some View {
        HStack(spacing: 18) {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(controller.selected.count) SELECTED")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                Text(selectionSize)
                    .font(.system(size: 8, weight: .medium, design: .monospaced))
                    .foregroundStyle(Palette.muted)
            }
            Spacer()
            if controller.phase == .downloading {
                VStack(alignment: .trailing, spacing: 7) {
                    HStack(spacing: 12) {
                        Text(controller.galleryProgress)
                        Text(controller.downloadProgressText)
                            .foregroundStyle(Palette.ink)
                    }
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(Palette.muted)
                    GeometryReader { geometry in
                        ZStack(alignment: .leading) {
                            Rectangle().fill(Palette.raised)
                            Rectangle()
                                .fill(Palette.signal)
                                .frame(width: geometry.size.width * controller.downloadProgress)
                        }
                    }
                    .frame(width: 250, height: 3)
                }
            } else if !controller.galleryProgress.isEmpty {
                Text(controller.galleryProgress)
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
            }
            Button(action: controller.downloadSelection) {
                HStack(spacing: 28) {
                    Text("DOWNLOAD ORIGINALS")
                    Image(systemName: "arrow.down.to.line")
                }
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .padding(.horizontal, 16)
                .frame(height: 40)
                .background(controller.selected.isEmpty ? Palette.raised : Palette.signal)
                .foregroundStyle(controller.selected.isEmpty ? Palette.muted : Color.white)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(controller.selected.isEmpty || controller.isBusy)
        }
        .padding(.horizontal, 22)
        .frame(height: 66)
        .background(Palette.panel)
    }

    private var gallerySubtitle: String {
        guard !controller.items.isEmpty else { return "CACHE EMPTY / CAMERA DISCONNECTED" }
        let count = controller.objectCount == 0 ? controller.items.count : controller.objectCount
        if let date = controller.lastUpdated {
            return "\(count) OBJECTS / CACHE \(date.formatted(date: .abbreviated, time: .shortened).uppercased())"
        }
        return "\(count) OBJECTS / LOCAL THUMBNAIL CACHE"
    }

    private var selectionSize: String {
        let bytes = controller.items
            .filter { controller.selected.contains($0.handle) }
            .reduce(UInt64(0)) { $0 + $1.size }
        return ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file).uppercased()
    }

    private func stepColor(_ index: Int) -> Color {
        guard let current = controller.phase.progressIndex else { return Palette.muted.opacity(0.55) }
        if index < current { return Palette.ink.opacity(0.6) }
        if index == current { return Palette.signal }
        return Palette.muted.opacity(0.4)
    }
}

private extension View {
    func railLabel() -> some View {
        font(.system(size: 8, weight: .bold, design: .monospaced))
            .foregroundStyle(Palette.muted)
            .tracking(1.4)
    }
}

@main
private struct FujiGalleryApp: App {
    var body: some Scene {
        WindowGroup("Fuji Gallery") {
            ContentView()
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1180, height: 760)
    }
}
