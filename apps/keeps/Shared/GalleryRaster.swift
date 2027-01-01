import CryptoKit
import Foundation
import ImageIO
import CoreGraphics

/// Fixed rows give both platforms O(1) hit ranges even for a nearly empty 100,000-frame card.
struct GalleryLayout: Equatable {
    let count: Int
    let columns: Int
    let width: CGFloat
    let height: CGFloat
    let inset: CGFloat
    let gap: CGFloat
    var stride: CGFloat { height + gap }
    var rows: Int { (count + columns - 1) / columns }
    var extent: CGFloat { max(0, CGFloat(rows) * stride - gap) }

    init(count: Int, available: CGFloat, columns: Int, inset: CGFloat, gap: CGFloat, aspect: CGFloat) {
        self.count = count
        self.columns = max(1, columns)
        self.inset = inset
        self.gap = gap
        width = max(1, (available - 2 * inset - CGFloat(self.columns - 1) * gap) / CGFloat(self.columns))
        height = max(1, (width / aspect).rounded())
    }

    func frame(_ i: Int) -> CGRect {
        CGRect(x: inset + CGFloat(i % columns) * (width + gap), y: CGFloat(i / columns) * stride,
               width: width, height: height)
    }

    func range(top: CGFloat, viewport: CGFloat, extraRows: Int = 0) -> Range<Int> {
        guard count > 0, viewport > 0, top.isFinite, viewport.isFinite else { return 0..<0 }
        let first = max(0, (top >= extent ? rows : Int(floor(max(0, top) / stride))) - extraRows)
        let end = Int(ceil(min(extent, max(0, top + viewport)) / stride)) + extraRows
        return min(count, first * columns)..<min(count, max(first, end) * columns)
    }
}

extension GalleryItem {
    var letterboxed: Bool { height > 0 && UInt64(width) * 2 == UInt64(height) * 3 }
}

struct RasterKey: Hashable {
    let url: URL
    let pixels: Int
    let orientation: Int?
    let padded: Bool

    // Buckets keep small changes in window width from invalidating every tile.
    static func gridSize(_ points: CGFloat, scale: CGFloat) -> Int {
        let target = points * scale * 1.5
        return target <= 320 ? 320 : target <= 480 ? 480 : 640
    }

    func decode() -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let raw = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: orientation == nil,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: pixels
              ] as CFDictionary) else { return nil }
        var image = raw
        if padded, raw.width * 3 == raw.height * 4 {
            let h = raw.width * 2 / 3 & ~1
            image = raw.cropping(to: CGRect(x: 0, y: (raw.height - h) / 2, width: raw.width, height: h)) ?? raw
        }
        return Self.oriented(image, orientation: orientation)
    }

    static func oriented(_ image: CGImage, orientation: Int?) -> CGImage? {
        // Fuji supplies orientation in object metadata separately from the JPEG.
        let angle: CGFloat
        switch orientation {
        case 3: angle = .pi
        case 6: angle = -.pi / 2
        case 8: angle = .pi / 2
        default: return image
        }
        let swap = orientation != 3
        let w = swap ? image.height : image.width
        let h = swap ? image.width : image.height
        guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                space: image.colorSpace?.model == .rgb ? image.colorSpace! : CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.translateBy(x: CGFloat(w) / 2, y: CGFloat(h) / 2)
        context.rotate(by: angle)
        context.draw(image, in: CGRect(x: -CGFloat(image.width) / 2, y: -CGFloat(image.height) / 2,
                                       width: CGFloat(image.width), height: CGFloat(image.height)))
        return context.makeImage()
    }
}

/// Synchronous memory hits, coalesced disk reads, no more than three decoders.
/// Only the main actor owns the request table. Completion never targets a recycled cell.
@MainActor final class GalleryRaster {
    static let shared = GalleryRaster()
    typealias Completion = (CGImage?) -> Void
    private final class Key: NSObject {
        let value: RasterKey
        init(_ value: RasterKey) { self.value = value }
        override var hash: Int { value.hashValue }
        override func isEqual(_ object: Any?) -> Bool { (object as? Key)?.value == value }
    }
    @MainActor private final class Job {
        let operation = BlockOperation()
        var listeners: [Int: Completion] = [:]
    }
    struct Ticket {
        fileprivate let key: RasterKey
        fileprivate let id: Int
    }
    private let workers = OperationQueue()
    private let cache = NSCache<Key, CGImage>()
    private var requests: [RasterKey: Job] = [:]
    private var serial = 0

    init() {
        workers.maxConcurrentOperationCount = 3
        workers.qualityOfService = .userInitiated
        #if os(iOS)
        cache.totalCostLimit = 64 * 1024 * 1024
        #else
        cache.totalCostLimit = 128 * 1024 * 1024
        #endif
    }

    func cached(_ key: RasterKey) -> CGImage? { cache.object(forKey: Key(key)) }

    func request(_ key: RasterKey, prefetch: Bool = false, completion: @escaping Completion) -> Ticket? {
        if let image = cached(key) { completion(image); return nil }
        serial &+= 1
        let ticket = Ticket(key: key, id: serial)
        if let job = requests[key] {
            job.listeners[serial] = completion
            if !prefetch { job.operation.queuePriority = .veryHigh }
            return ticket
        }
        let job = Job()
        requests[key] = job
        job.listeners[serial] = completion
        job.operation.queuePriority = prefetch ? .low : .veryHigh
        job.operation.addExecutionBlock { [weak self, weak job] in
            let image = autoreleasepool { key.decode() }
            DispatchQueue.main.async { [weak self, weak job] in
                guard let self, let job, self.requests[key] === job else { return }
                self.requests.removeValue(forKey: key)
                if let image {
                    self.cache.setObject(image, forKey: Key(key), cost: image.bytesPerRow * image.height)
                }
                for callback in job.listeners.values { callback(image) }
            }
        }
        workers.addOperation(job.operation)
        return ticket
    }

    func cancel(_ ticket: Ticket?) {
        guard let ticket, let job = requests[ticket.key] else { return }
        job.listeners.removeValue(forKey: ticket.id)
        if job.listeners.isEmpty {
            requests.removeValue(forKey: ticket.key)
            job.operation.cancel()
        }
    }

    func load(_ key: RasterKey) async -> CGImage? {
        if let hit = cached(key) { return hit }
        guard !Task.isCancelled else { return nil }
        let pending = Pending()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                pending.continuation = continuation
                pending.ticket = request(key) { image in pending.finish(image) }
            }
        } onCancel: {
            Task { @MainActor in
                self.cancel(pending.ticket)
                pending.finish(nil)
            }
        }
    }

    @MainActor private final class Pending {
        var continuation: CheckedContinuation<CGImage?, Never>?
        var ticket: Ticket?
        func finish(_ image: CGImage?) {
            continuation?.resume(returning: image)
            continuation = nil
        }
    }
}

/// A lightbox-only JPEG. Originals and the gallery index never reference these
/// files. The camera thumbnail plus metadata identifies the rendered preview,
/// even when the same PTP handle is reused by a different card.
struct DetailPreview {
    let item: GalleryItem
    let thumbnail: URL
    var directory = URL.cachesDirectory.appendingPathComponent("FrameLink/Detail", isDirectory: true)
    private static let writer: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.qualityOfService = .utility
        return queue
    }()
    private static let limit = 96 * 1024 * 1024
    static let pixels = 2048

    private func destination() -> URL? {
        guard item.hasPreview, let file = try? FileHandle(forReadingFrom: thumbnail) else { return nil }
        defer { try? file.close() }
        guard let bytes = try? file.read(upToCount: 1_048_577), bytes.count <= 1_048_576,
              bytes.starts(with: [0xff, 0xd8]) else { return nil }
        let metadata = [item.filename, item.capturedAt, String(item.width), String(item.height),
                        String(item.orientation ?? 0), String(item.size)]
        guard let fields = try? JSONEncoder().encode(metadata) else { return nil }
        var hash = SHA256()
        hash.update(data: fields)
        hash.update(data: bytes)
        let key = hash.finalize().map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent(key + ".jpg")
    }

    func cached() async -> CGImage? {
        await Task.detached(priority: .userInitiated) {
            guard let url = destination(), FileManager.default.fileExists(atPath: url.path) else { return nil }
            return RasterKey(url: url, pixels: Self.pixels, orientation: 1, padded: false).decode()
        }.value
    }

    /// Only request an existing thumbnail. Generating one from an incomplete
    /// baseline JPEG could produce a partially gray frame.
    static func embedded(in prefix: Data, item: GalleryItem) -> CGImage? {
        guard prefix.count <= 1_048_576, prefix.starts(with: [0xff, 0xd8]),
              let source = CGImageSourceCreateWithData(prefix as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: false,
                kCGImageSourceCreateThumbnailFromImageIfAbsent: false,
                kCGImageSourceCreateThumbnailWithTransform: item.orientation == nil,
                kCGImageSourceThumbnailMaxPixelSize: pixels,
                kCGImageSourceShouldCacheImmediately: true
              ] as CFDictionary), max(image.width, image.height) > 640,
              item.width > 0, item.height > 0 else { return nil }
        let aspect = Double(max(item.width, item.height)) / Double(min(item.width, item.height))
        let actual = Double(max(image.width, image.height)) / Double(min(image.width, image.height))
        guard abs(aspect - actual) < 0.02 else { return nil }
        return RasterKey.oriented(image, orientation: item.orientation)
    }

    func store(original: URL) {
        Self.writer.addOperation {
            autoreleasepool { try? write(original: original) }
        }
    }

    func write(original: URL) throws {
        guard let url = destination(), !FileManager.default.fileExists(atPath: url.path),
              let image = RasterKey(url: original, pixels: Self.pixels, orientation: item.orientation, padded: false).decode(),
              max(image.width, image.height) > 640 else { return }
        let bytes = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(bytes, "public.jpeg" as CFString, 1, nil) else { return }
        CGImageDestinationAddImage(writer, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(writer) else { return }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try (bytes as Data).write(to: url, options: .atomic)
        try trim(to: Self.limit)
    }

    func trim(to limit: Int) throws {
        let files = try FileManager.default.contentsOfDirectory(at: directory,
            includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey])
        var total = 0
        var entries: [(url: URL, bytes: Int, date: Date)] = []
        for file in files where file.pathExtension == "jpg" && file.deletingPathExtension().lastPathComponent.count == 64 {
            let info = try file.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            guard let bytes = info.fileSize, let date = info.contentModificationDate else { continue }
            total += bytes
            entries.append((file, bytes, date))
        }
        guard total > limit else { return }
        for file in entries.sorted(by: { $0.date < $1.date }) {
            try FileManager.default.removeItem(at: file.url)
            total -= file.bytes
            if total <= limit * 9 / 10 { break }
        }
    }
}
