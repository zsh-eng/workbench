import AppKit
import ImageIO
import QuartzCore

/// In-process AppKit component benchmark. No camera, injection of input events
/// or visible window. This measures main-thread recycling, not display FPS.
@main struct GridBench {
    @MainActor static func main() async throws {
        setbuf(stdout, nil)
        _ = NSApplication.shared
        let fs = FileManager.default
        let root = fs.temporaryDirectory.appendingPathComponent("FrameLink-test-\(UUID())")
        let cache = root.appendingPathComponent("gallery-cache")
        try fs.createDirectory(at: cache, withIntermediateDirectories: true)
        defer { try? fs.removeItem(at: root) }
        let local = URL.applicationSupportDirectory.appendingPathComponent("FujiGalleryPrototype/gallery-cache")
        let original = try JSONDecoder().decode(GalleryManifest.self, from: Data(contentsOf: local.appendingPathComponent("gallery.json")))
        let examples = original.items.filter { $0.hasPreview && !$0.thumbnail.contains("..") && !$0.thumbnail.hasPrefix("/") }
        precondition(examples.count >= 5, "Requires saved camera preview files")
        for (i, item) in examples.prefix(204).enumerated() {
            try fs.copyItem(at: local.appendingPathComponent(item.thumbnail), to: cache.appendingPathComponent("\(i).jpg"))
        }
        let count = min(204, examples.count)
        let frames: [GalleryItem] = (0..<10_000).map { i in
            let example = examples[i % count]
            var item = GalleryItem.placeholder(handle: UInt32(i + 1), generation: "bench")
            item.width = example.width; item.height = example.height
            item.filename = example.filename; item.orientation = example.orientation
            item.localID = "bench-\(i)"
            item.thumbnail = "\(i % count).jpg"
            return item
        }
        let manifest = GalleryManifest(cameraState: 0, objectCount: frames.count, items: frames)
        try JSONEncoder().encode(manifest).write(to: cache.appendingPathComponent("gallery.json"))
        let controller = GalleryController(demo: true, storageURL: root)
        let grid = GridScroll()
        grid.frame = CGRect(x: 0, y: 0, width: 892, height: 698)
        grid.layoutSubtreeIfNeeded()
        grid.configure(MacGrid(roll: controller, density: 1, rotations: [:], inspect: { _ in }))
        grid.layoutSubtreeIfNeeded()
        guard let document = grid.documentView else { fatalError("Missing document") }
        precondition(document.frame.height > 100_000 && document.subviews.count > 10)
        print("10,000 slots • \(count) unique local JPEGs • 892 × 698 pt")
        for step in [32, 142, 698] {
            var samples = [Double]()
            var peak = 0
            let iterations = step == 698 ? 100 : 320
            for i in 1...iterations {
                let start = CACurrentMediaTime()
                autoreleasepool {
                    grid.contentView.scroll(to: CGPoint(x: 0, y: i * step))
                    grid.reflectScrolledClipView(grid.contentView)
                    grid.layoutSubtreeIfNeeded()
                }
                samples.append(1000 * (CACurrentMediaTime() - start))
                peak = max(peak, document.subviews.count)
                // Let decoders deliver between steps. Deliberately excluded from the timing.
                try await Task.sleep(nanoseconds: 3_000_000)
            }
            precondition(document.subviews.count > 0 && peak <= 80)
            precondition(document.subviews.allSatisfy { $0.isHidden || abs($0.frame.minY - grid.contentView.bounds.minY) < 1400 })
            samples.sort()
            let over = samples.filter { $0 > 1000 / 120 }.count
            print(String(format: "%d pt/update, %d bound at peak, p50 %.3f ms, p95 %.3f ms, max %.3f ms, over 8.33 ms %d/%d",
                         step, peak, samples[iterations / 2], samples[iterations * 95 / 100], samples.last!, over, iterations))
        }
        grid.clear()
    }
}
