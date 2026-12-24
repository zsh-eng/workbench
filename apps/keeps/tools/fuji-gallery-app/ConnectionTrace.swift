import Foundation

// A closed vocabulary keeps identities, paths, packet data and free-form
// errors out of traces even when the worker's diagnostics contain them.
enum LinkEvent: String, Codable {
    case start, scan, link, services, confirm, refresh, register, network_read
    case ap_start, ap_ready, wifi_join, tcp_connect, initialize, session_open, access_wait
    case gallery_setup, object_list, ready, first_preview, first_tile, twelve_previews
    case extension_info, extension_thumb, folder_index, date_index, object_count
    case ap_rejected, ap_busy, ap_retry, ap_reserved
    case tcp_refused, tcp_unreachable, tcp_denied, tcp_timeout, tcp_other
    case detail_hit, embedded_hit, embedded_miss
    case warm_preview, reuse_start, focus_start, focus_ready, original_start, original_ready
    case download, saved, cancel, timeout, failed, closed
}

final class ConnectionTrace: @unchecked Sendable {
    enum Mode: String, Codable { case pair, reconnect, demo, fixture }
    struct Point: Codable {
        let version: Int
        let platform: String
        let mode: Mode
        let event: LinkEvent
        let ms: Int
        let count: Int?
    }
    private static let io = DispatchQueue(label: "FrameLink.trace", qos: .utility)
    private let start = ContinuousClock.now
    private let mode: Mode
    var modeIsReconnect: Bool { mode == .reconnect || mode == .fixture }
    let url: URL
    // Only touched on io. Capture the timestamp before enqueueing the write.
    private var file: FileHandle?
    private var finished = false
    private var seen = Set<LinkEvent>()

    init(directory: URL, mode: Mode) {
        self.mode = mode
        url = directory.appendingPathComponent("run-\(UUID().uuidString).jsonl")
        Self.io.async { [self] in
            let fs = FileManager.default
            do {
                try fs.createDirectory(at: directory, withIntermediateDirectories: true)
                let previous = try fs.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.creationDateKey])
                    .filter {
                        let name = $0.deletingPathExtension().lastPathComponent
                        return $0.pathExtension == "jsonl" && name.hasPrefix("run-")
                            && UUID(uuidString: String(name.dropFirst(4))) != nil
                            && (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
                    }
                    .map { ($0, (try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast) }
                    .sorted { $0.1 > $1.1 }
                for (old, _) in previous.dropFirst(29) { try? fs.removeItem(at: old) }
                guard fs.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
                    else { throw CocoaError(.fileWriteUnknown) }
                file = try FileHandle(forWritingTo: url)
                write(.start, at: 0, count: nil)
            } catch { NSLog("Frame Link could not start a connection trace") }
        }
    }

    func mark(_ event: LinkEvent, count: Int? = nil) {
        let d = start.duration(to: .now).components
        let ms = Int(d.seconds * 1000 + d.attoseconds / 1_000_000_000_000_000)
        Self.io.async { [self] in write(event, at: ms, count: count) }
    }

    private func write(_ event: LinkEvent, at ms: Int, count: Int?) {
        guard !finished, let file else { return }
        if !seen.insert(event).inserted && ![.link, .tcp_connect, .wifi_join, .download, .saved,
            .ap_rejected, .tcp_refused, .tcp_unreachable, .tcp_denied, .tcp_timeout, .tcp_other,
            .embedded_hit, .embedded_miss, .detail_hit, .reuse_start, .focus_start, .focus_ready, .original_start, .original_ready].contains(event) { return }
        #if os(iOS)
        let platform = "ios"
        #else
        let platform = "mac"
        #endif
        do {
            var data = try JSONEncoder().encode(Point(version: 1, platform: platform, mode: mode,
                                                      event: event, ms: ms, count: count))
            data.append(10)
            try file.write(contentsOf: data)
            if [.closed, .failed, .timeout].contains(event) {
                finished = true
                try file.close()
            }
        } catch { finished = true; NSLog("Frame Link could not finish a connection trace") }
    }

    static func flushForTesting() { io.sync {} }
}
