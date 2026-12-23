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
