import Foundation

struct GalleryManifest: Codable {
    let cameraState: Int
    let objectCount: Int
    let items: [GalleryItem]
}

struct GalleryItem: Codable, Identifiable, Hashable {
    let handle: UInt32
    var filename: String
    var size: UInt64
    var width: UInt32
    var height: UInt32
    var format: UInt16
    var capturedAt: String
    var thumbnail: String
    // Optional fields allow old batch manifests to remain readable, offline only.
    var localID: String?
    var generation: String?
    var previewError: String? = nil

    var id: String { localID ?? "legacy-\(handle)-\(filename)" }
    var hasPreview: Bool { !thumbnail.isEmpty }

    static func placeholder(handle: UInt32, generation: String) -> GalleryItem {
        GalleryItem(handle: handle, filename: "FRAME \(handle)", size: 0,
                    width: 0, height: 0, format: 0, capturedAt: "", thumbnail: "",
                    localID: UUID().uuidString, generation: generation)
    }
}

struct SessionEvent: Decodable {
    let event: String
    var request: UInt32?
    var handle: UInt32?
    var cameraState: Int?
    var handles: [UInt32]?
    var size: UInt64?
    var width: UInt32?
    var height: UInt32?
    var format: UInt16?
    var filename: String?
    var capturedAt: String?
    var thumbnail: String?
    var bytes: UInt64?
    var total: UInt64?
    var code: Int?
    var message: String?
}

struct GalleryCommand: Equatable {
    enum Kind: String { case thumb, download, quit }
    let kind: Kind
    let request: UInt32
    let handle: UInt32
    var line: String { "\(kind.rawValue) \(request) \(handle)\n" }
}

/// One outstanding command. Downloads take priority after the current command ends.
/// Lazy-grid visibility is an estimate; prefetch is bounded, not a full-card scan.
struct GalleryWorkQueue {
    let handles: [UInt32]
    private let positions: [UInt32: Int]
    var visible = Set<UInt32>()
    private(set) var completed = Set<UInt32>()
    private(set) var failed = Set<UInt32>()
    private(set) var active: GalleryCommand?
    private var downloads: [UInt32] = []
    private var nextRequest: UInt32 = 1

    init(handles: [UInt32]) {
        self.handles = handles
        positions = Dictionary(uniqueKeysWithValues: handles.enumerated().map { ($1, $0) })
    }

    mutating func enqueueDownloads(_ handles: [UInt32]) {
        for handle in handles where completed.contains(handle) && !downloads.contains(handle) {
            downloads.append(handle)
        }
    }

    mutating func next() -> GalleryCommand? {
        guard active == nil, nextRequest < UInt32.max else { return nil }
        let kind: GalleryCommand.Kind
        let handle: UInt32
        if !downloads.isEmpty {
            kind = .download
            handle = downloads.removeFirst()
        } else {
            let visiblePositions = visible.compactMap { positions[$0] }.sorted()
            var candidates = visiblePositions
            var added = Set(candidates)
            for index in visiblePositions {
                for nearby in max(0, index - 6)..<min(handles.count, index + 13) {
                    if candidates.count >= 96 { break }
                    if added.insert(nearby).inserted { candidates.append(nearby) }
                }
            }
            if visiblePositions.isEmpty { candidates = Array(handles.indices.prefix(24)) }
            guard let index = candidates.first(where: {
                !completed.contains(handles[$0]) && !failed.contains(handles[$0])
            }) else { return nil }
            kind = .thumb
            handle = handles[index]
        }
        let command = GalleryCommand(kind: kind, request: nextRequest, handle: handle)
        nextRequest += 1
        active = command
        return command
    }

    @discardableResult
    mutating func finish(request: UInt32, success: Bool) -> GalleryCommand? {
        guard let command = active, command.request == request else { return nil }
        if command.kind == .thumb {
            if success { completed.insert(command.handle) }
            else { failed.insert(command.handle) }
        }
        active = nil
        return command
    }

    mutating func quit() -> GalleryCommand? {
        guard active == nil, nextRequest < UInt32.max else { return nil }
        let command = GalleryCommand(kind: .quit, request: nextRequest, handle: 0)
        nextRequest += 1
        active = command
        return command
    }
}

/// Decode only complete lines. A split UTF-8 character must not corrupt a log line.
struct SessionLineBuffer {
    private var bytes = Data()
    mutating func append(_ data: Data) throws -> [String] {
        bytes.append(data)
        var lines: [String] = []
        while let end = bytes.firstIndex(of: 10) {
            guard bytes.distance(from: bytes.startIndex, to: end) <= 2_000_000 else {
                throw CocoaError(.fileReadCorruptFile)
            }
            lines.append(String(decoding: bytes[..<end], as: UTF8.self))
            bytes.removeSubrange(...end)
        }
        guard bytes.count <= 2_000_000 else { throw CocoaError(.fileReadCorruptFile) }
        return lines
    }
}

enum ConnectionPhase: Int, CaseIterable {
    case offline, bluetooth, startingWiFi, joiningWiFi, openingPTP, loadingGallery, ready, downloading, error
    var code: String {
        ["STANDBY", "BLE LINK", "AP START", "WIFI LINK", "PTP/IP", "PREVIEWS", "LIVE SESSION", "TRANSFER", "FAULT"][rawValue]
    }
    var title: String {
        ["Camera offline", "Connecting by Bluetooth", "Starting camera Wi-Fi", "Joining camera Wi-Fi",
         "Opening camera session", "Loading thumbnails", "Camera ready", "Downloading originals", "Connection stopped"][rawValue]
    }
    var progressIndex: Int? {
        switch self {
        case .bluetooth: return 0
        case .startingWiFi: return 1
        case .joiningWiFi: return 2
        case .openingPTP: return 3
        case .loadingGallery: return 4
        case .ready, .downloading: return 5
        default: return nil
        }
    }
}
