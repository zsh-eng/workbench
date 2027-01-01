import Foundation
import ImageIO

@main
struct GalleryAppTests {
    static func checkDetailCache(in root: URL, thumbnail: URL) async throws {
        func jpeg(_ w: Int, _ h: Int) -> Data {
            let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            let data = NSMutableData()
            let writer = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil)!
            CGImageDestinationAddImage(writer, context.makeImage()!, nil)
            precondition(CGImageDestinationFinalize(writer))
            return data as Data
        }
        // EXIF APP1 with an empty IFD0 and a JPEG in IFD1.
        func withPreview(_ small: Data, in original: Data) -> Data {
            var exif = Data("Exif\0\0II".utf8)
            exif.append(contentsOf: [42,0,8,0,0,0, 0,0,14,0,0,0, 3,0,
                3,1,3,0,1,0,0,0,6,0,0,0, 1,2,4,0,1,0,0,0,56,0,0,0,
                2,2,4,0,1,0,0,0])
            withUnsafeBytes(of: UInt32(small.count).littleEndian) { exif.append(contentsOf: $0) }
            exif.append(Data(count: 4))
            exif.append(small)
            var combined = Data([255,216,255,225])
            withUnsafeBytes(of: UInt16(exif.count + 2).bigEndian) { combined.append(contentsOf: $0) }
            combined.append(exif)
            combined.append(original.dropFirst(2))
            return combined
        }
        var item = GalleryItem.placeholder(handle: 7, generation: "fixture")
        item.width = 3000; item.height = 2000; item.orientation = 6
        item.thumbnail = "thumb.jpg"; item.filename = "frame.jpg"
        let original = jpeg(3000, 2000)
        let source = root.appendingPathComponent("original.jpg")
        try original.write(to: source)
        let medium = jpeg(1200, 800)
        let prefix = Data(withPreview(medium, in: original).prefix(medium.count + 2048))
        let embedded = DetailPreview.embedded(in: prefix, item: item)
        precondition(embedded?.width == 800 && embedded?.height == 1200, "Missing embedded preview")
        precondition(DetailPreview.embedded(in: original, item: item) == nil)
        precondition(DetailPreview.embedded(in: withPreview(jpeg(160, 120), in: original), item: item) == nil)
        precondition(DetailPreview.embedded(in: Data([255,216]), item: item) == nil)
        let folder = root.appendingPathComponent("details")
        let detail = DetailPreview(item: item, thumbnail: thumbnail, directory: folder)
        try detail.write(original: source)
        let hit = await detail.cached()
        precondition(hit?.height == 2048 && hit?.width == 1365)
        let other = DetailPreview(item: item, thumbnail: source, directory: folder)
        let miss = await other.cached()
        precondition(miss == nil, "Reused a handle with different preview pixels")
        try detail.trim(to: 0)
        let removed = await detail.cached()
        precondition(removed == nil)
        print("PASS: partial JPEG embedded preview, fallback, orientation, detail cache isolation and eviction")
    }

    static func checkLightbox() {
        // Reproduce the two overlapping visibleRects observed in the Mac demo.
        // A scroll must reach exactly one handler regardless of monitor order.
        let photo = CGRect(x: 28, y: 92, width: 1094, height: 538)
        let stripFrame = CGRect(x: 227, y: 630, width: 696, height: 46)
        let window = CGRect(x: 0, y: 0, width: 1150, height: 745)
        func accepts(_ region: CGRect, _ point: CGPoint) -> Bool {
            LightboxInput.contains(CGPoint(x: point.x - region.minX, y: point.y - region.minY),
                                   bounds: CGRect(origin: .zero, size: region.size),
                                   visible: window.offsetBy(dx: -region.minX, dy: -region.minY))
        }
        for regions in [[photo, stripFrame], [stripFrame, photo]] {
            precondition(regions.filter { accepts($0, CGPoint(x: 575, y: 652)) } == [stripFrame])
            precondition(regions.filter { accepts($0, CGPoint(x: 575, y: 325)) } == [photo])
            precondition(!regions.contains { accepts($0, CGPoint(x: 575, y: 700)) })
        }
        let viewport = CGSize(width: 1000, height: 600)
        let source = CGSize(width: 3000, height: 2000)
        let tile = CGRect(x: 620, y: 140, width: 162, height: 132)
        for turns in 0...3 {
            let start = LightboxTransform.cover(source: source, turns: turns, tile: tile)
            precondition(start.crop == tile && start.image.contains(tile))
            precondition(start.image.midX == tile.midX && start.image.midY == tile.midY)
            let aspect: CGFloat = turns.isMultiple(of: 2) ? 1.5 : 2.0 / 3.0
            precondition(abs(start.image.width / start.image.height - aspect) < 0.001)
        }
        var view = LightboxTransform()
        let fitted = view.frame(source: source, turns: 0, in: viewport)
        precondition(fitted == CGRect(x: 50, y: 0, width: 900, height: 600))
        let rotated = view.frame(source: source, turns: 1, in: viewport)
        precondition(!rotated.contains(CGPoint(x: 120, y: 20)))
        precondition(rotated.contains(CGPoint(x: 500, y: 300)))
        let cursor = CGPoint(x: 650, y: 250)
        view.zoom(to: 2, at: cursor, content: fitted.size, in: viewport)
        precondition(view.offset == CGSize(width: -150, height: 50))
        let enlarged = view.frame(source: source, turns: 0, in: viewport)
        view.scroll(dx: 12, dy: -24, precise: true, content: enlarged.size, in: viewport)
        precondition(view.offset == CGSize(width: -138, height: 26))
        view.scroll(dx: 0, dy: -1, precise: false, content: enlarged.size, in: viewport)
        precondition(view.offset == CGSize(width: -138, height: 10))
        view.pan(to: CGSize(width: 900, height: -900), content: enlarged.size, in: viewport)
        precondition(view.offset == CGSize(width: 400, height: -300))
        view.zoom(to: 10, at: cursor, content: enlarged.size, in: viewport)
        precondition(view.scale == 6)
        view.zoom(to: 0.5, at: cursor, content: .zero, in: viewport)
        precondition(view == LightboxTransform())
        view.zoom(to: 2, at: cursor, content: rotated.size, in: viewport)
        precondition(view.offset == CGSize(width: 0, height: 50))
        view.scroll(dx: 100, dy: -600, precise: true, content: view.frame(source: source, turns: 1, in: viewport).size, in: viewport)
        precondition(view.offset == CGSize(width: 0, height: -300))

        var strip = FilmstripScrub()
        let pitch = FilmstripScrub.pitch
        var cursorIndex = 14
        for dx: CGFloat in [-8, -12, -34, -54, 0, 54] {
            let points = FilmstripScrub.horizontalDelta(dx: dx, dy: dx == 0 ? 745 : 1)
            cursorIndex = strip.advance(index: cursorIndex, count: 42, points: points)
        }
        precondition(cursorIndex == 15 && abs(strip.remainder) < 0.001)
        strip = FilmstripScrub()
        precondition(FilmstripScrub.horizontalDelta(dx: 0, dy: pitch) == 0)
        precondition(FilmstripScrub.horizontalDelta(dx: -3, dy: -pitch) == 0)
        precondition(FilmstripScrub.horizontalDelta(dx: -pitch, dy: 3) == -pitch)
        precondition(FilmstripScrub.horizontalDelta(dx: pitch, dy: 0) == pitch)
        precondition(strip.advance(index: 0, count: 42, points: -pitch / 4) == 0)
        precondition(strip.advance(index: 0, count: 42, points: -pitch / 2) == 1)
        precondition(strip.remainder == 0.25)
        precondition(strip.advance(index: 1, count: 42, points: -10 * pitch) == 11)
        precondition(strip.advance(index: 11, count: 42, points: -42 * pitch) == 41)
        precondition(strip.remainder == 0)
        precondition(strip.advance(index: 41, count: 42, points: pitch) == 40)
        precondition(strip.advance(index: 40, count: 42, points: 50 * pitch) == 0)
        precondition(strip.advance(index: 0, count: 1, points: -pitch) == 0)
    }

    @MainActor
    static func waitFor(_ description: String, _ condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(6)
        while !condition(), Date() < deadline { try? await Task.sleep(nanoseconds: 20_000_000) }
        precondition(condition(), "Timed out: \(description)")
    }

    @MainActor
    static func main() async throws {
        checkLightbox()
        var launch = CameraWiFiLaunch()
        precondition(launch.indication([0, 128]) == .wait)
        precondition(launch.writeAccepted() == .readDetail)
        precondition(launch.detail([2, 0]) == .delayRetry)
        precondition(launch.retryDue() == .sendRetry)
        precondition(launch.writeAccepted() == .wait)
        precondition(launch.indication([0, 128]) == .readDetail)
        precondition(launch.detail([2, 0]) == .refused(2))
        precondition(launch.retryDue() == .wait)
        for bytes: [UInt8] in [[], [2], [2, 0, 0], [0, 2], [3, 0]] {
            var test = CameraWiFiLaunch()
            precondition(test.writeAccepted() == .wait)
            precondition(test.indication([0, 128]) == .readDetail)
            guard case .refused = test.detail(bytes) else { preconditionFailure() }
        }
        var early = CameraWiFiLaunch()
        precondition(early.indication([2, 128]) == .wait)
        precondition(early.indication([1, 128]) == .wait)
        precondition(early.writeAccepted() == .join)
        precondition(early.indication([1, 128]) == .wait)
        var late = CameraWiFiLaunch()
        precondition(late.writeAccepted() == .wait)
        precondition(late.indication([0, 128]) == .readDetail)
        precondition(late.detail([2, 0]) == .delayRetry)
        precondition(late.indication([1, 128]) == .join)
        precondition(late.retryDue() == .wait)
        var pager = GalleryWorkQueue(handles: Array(1...50))
        pager.focus = 21
        pager.pendingOriginal = 21
        for handle: UInt32 in [21,22,20,23,19,24,18] {
            let c = pager.next()!
            precondition(c.kind == .thumb && c.handle == handle)
            pager.finish(request: c.request, success: true)
        }
        precondition(pager.next()?.kind == .focus)
        pager.pendingOriginal = 21
        pager.focus = 22
        precondition(pager.pendingOriginal == nil)
        var picks = GalleryPicks()
        for handle: UInt32 in [42, 7, 98, 7] { picks.toggle(handle) }
        precondition(picks.handles == [42, 98] && picks[98] == 2 && picks[7] == nil)
        picks.toggle(7)
        picks.remove(42)
        precondition(picks.handles == [98, 7] && picks[98] == 1 && picks[7] == 2)
        picks.remove(7)
        picks.remove(98)
        precondition(picks.isEmpty)

        var queue = GalleryWorkQueue(handles: (1...1000).map(UInt32.init))
        queue.visible = [500, 501]
        let first = queue.next()!
        precondition(first.handle == 500 && first.kind == .thumb)
        precondition(queue.next() == nil, "Only one command may be active")
        precondition(queue.finish(request: 99, success: true) == nil, "Reject stale completion")
        queue.finish(request: first.request, success: true)
        let second = queue.next()!
        precondition(second.handle == 501)
        queue.enqueueDownloads([500])
        queue.finish(request: second.request, success: true)
        let download = queue.next()!
        precondition(download.kind == .download && download.handle == 500)
        queue.finish(request: download.request, success: true)
        queue.visible = [900]
        let scrolled = queue.next()!
        precondition(scrolled.handle == 900, "New visible work must precede old prefetch")
        queue.finish(request: scrolled.request, success: false)
        precondition(queue.next()?.handle != 900, "Do not loop on a failed thumbnail")

        var bounded = GalleryWorkQueue(handles: (1...1000).map(UInt32.init))
        bounded.visible = [500]
        var count = 0
        while let command = bounded.next() { count += 1; bounded.finish(request: command.request, success: true) }
        precondition(count == 19, "Prefetch must not scan the whole card")
        var empty = GalleryWorkQueue(handles: [])
        precondition(empty.next() == nil)
        var lines = SessionLineBuffer()
        let utf8 = Array("one\n山\ntwo\n".utf8)
        let firstLines = try lines.append(Data(utf8.prefix(5)))
        let remainingLines = try lines.append(Data(utf8.dropFirst(5)))
        precondition(firstLines == ["one"] && remainingLines == ["山", "two"])
        do { _ = try lines.append(Data(repeating: 65, count: 2_000_001)); preconditionFailure("Unbounded line") }
        catch {}
        let generationA = GalleryItem.placeholder(handle: 7, generation: "a")
        let generationB = GalleryItem.placeholder(handle: 7, generation: "b")
        precondition(generationA.id != generationB.id)

        let root = FileManager.default.temporaryDirectory.appendingPathComponent("fuji-app-test-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let layout = GalleryLayout(count: 100_000, available: 506, columns: 5, inset: 1, gap: 1, aspect: 1)
        precondition(layout.range(top: 0, viewport: 100) == 0..<5)
        precondition(layout.range(top: 101, viewport: 202) == 5..<15)
        precondition(layout.range(top: layout.extent - 200, viewport: 300, extraRows: 3).upperBound == 100_000)
        for i in stride(from: 0, to: 100_000, by: 73) {
            let r = layout.range(top: layout.frame(i).minY, viewport: 800, extraRows: 3)
            precondition(r.contains(i) && r.count <= 75)
        }
        let short = GalleryLayout(count: 7, available: 506, columns: 5, inset: 1, gap: 1, aspect: 1)
        precondition(short.range(top: -5, viewport: 500) == 0..<7)
        precondition(short.range(top: 202, viewport: 100).isEmpty)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let sample = root.appendingPathComponent("sample.jpg")
        let pixels = CGContext(data: nil, width: 640, height: 480, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        let writer = CGImageDestinationCreateWithURL(sample as CFURL, "public.jpeg" as CFString, 1, nil)!
        CGImageDestinationAddImage(writer, pixels.makeImage()!, nil)
        precondition(CGImageDestinationFinalize(writer))
        try await checkDetailCache(in: root, thumbnail: sample)
        let key = RasterKey(url: sample, pixels: 320, orientation: 6, padded: true)
        let raster = GalleryRaster()
        var firstImage: CGImage?, secondImage: CGImage?
        let stale = raster.request(key) { _ in preconditionFailure("Delivered to a recycled cell") }
        _ = raster.request(key) { firstImage = $0 }
        _ = raster.request(key) { secondImage = $0 }
        raster.cancel(stale)
        await waitFor("coalesced raster") { firstImage != nil && secondImage != nil }
        precondition(firstImage === secondImage && firstImage?.width == 212 && firstImage?.height == 320)
        precondition(raster.cached(key) === firstImage)
        precondition(raster.cached(RasterKey(url: sample, pixels: 640, orientation: 1, padded: false)) == nil)
        print("PASS: 100k viewport, preview geometry, coalescing, cancellation and memory hits")
        let worker = URL(fileURLWithPath: CommandLine.arguments[1])
        let controller = GalleryController(demo: false, storageURL: root, testWorker: worker, testScenario: "trace")
        controller.connectAndLoad()
        await waitFor("incremental previews") { controller.phase == .ready && controller.items.allSatisfy(\.hasPreview) }
        precondition(controller.isConnected && controller.items.count == 2)
        precondition(controller.items.map(\.handle) == [7, 42])
        precondition(controller.items.first?.orientation == 8)
        controller.decodedTile(controller.items[0])
        controller.decodedTile(controller.items[1])
        let originalIDs = controller.items.map(\.id)
        controller.selectAll(); precondition(controller.selected.count == 2)
        controller.downloadSelection()
        await waitFor("same-session originals") { controller.downloadProgress == 1 && controller.phase == .ready }
        precondition(controller.isConnected && controller.selected.isEmpty)
        let saved = root.appendingPathComponent("test-downloads/photo-7.JPG")
        let savedBytes = try Data(contentsOf: saved)
        precondition(savedBytes.count == 16)
        controller.disconnect()
        await waitFor("clean shutdown") { !controller.hasLiveProcess }
        precondition(controller.phase == .offline && controller.selectableCount == 0)
        ConnectionTrace.flushForTesting()
        let files = try FileManager.default.contentsOfDirectory(at: controller.traces, includingPropertiesForKeys: nil)
        precondition(files.count == 1)
        let trace = try Data(contentsOf: files[0])
        let points = try trace.split(separator: 10).map { try JSONDecoder().decode(ConnectionTrace.Point.self, from: $0) }
        precondition(points.map(\.event) == [.start, .scan, .link, .services, .confirm, .register, .network_read,
            .ap_start, .ap_rejected, .ap_busy, .ap_retry, .ap_ready, .wifi_join, .wifi_join, .tcp_connect, .tcp_refused, .tcp_connect, .initialize, .session_open, .access_wait, .gallery_setup,
            .object_list, .ready, .first_preview, .first_tile, .download, .original_start, .original_ready, .original_start, .original_ready, .saved, .closed])
        precondition(points.map(\.ms) == points.map(\.ms).sorted())
        let text = String(decoding: trace, as: UTF8.self)
        precondition(!text.contains("private-network") && !text.contains("JPG") && !text.contains(root.path))
        controller.selectAll(); precondition(controller.selected.isEmpty)
        await waitFor("cache commit") {
            let manifest = root.appendingPathComponent("gallery-cache/gallery.json")
            guard let data = try? Data(contentsOf: manifest) else { return false }
            return (try? JSONDecoder().decode(GalleryManifest.self, from: data))?.items.count == 2
        }
        let offline = GalleryController(demo: false, storageURL: root)
        precondition(offline.items.count == 2 && offline.selectableCount == 0)

        controller.connectAndLoad()
        await waitFor("fresh generation") { controller.phase == .ready }
        precondition(controller.items.map(\.id) != originalIDs && controller.selected.isEmpty)
        precondition(controller.items[0].thumbnail != offline.items[0].thumbnail)
        precondition(controller.items[1].thumbnail == offline.items[1].thumbnail)
        precondition(controller.canSelect(controller.items[1]))
        var wrongPhoto = controller.items[1]
        wrongPhoto.capturedAt = "20261224T235900"
        precondition(!offline.items[1].matches(wrongPhoto))
        controller.disconnect()
        await waitFor("second shutdown") { !controller.hasLiveProcess }

        let hdRoot = root.appendingPathComponent("hd")
        let hd = GalleryController(demo: false, storageURL: hdRoot, testWorker: worker, testScenario: "reuse")
        hd.connectAndLoad()
        await waitFor("HD preview fixture") { hd.phase == .ready }
        hd.focus(7)
        hd.requestOriginal(hd.items[0])
        precondition(hd.pendingOriginal == 7)
        hd.focus(42)
        precondition(hd.pendingOriginal == nil)
        hd.focus(7)
        hd.requestOriginal(hd.items[0])
        hd.cancelPendingOriginal()
        precondition(hd.pendingOriginal == nil)
        hd.requestOriginal(hd.items[0])
        await waitFor("temporary original") { hd.fullPhoto?.handle == 7 && hd.fetching == nil }
        precondition(hd.pendingOriginal == nil)
        let local = hd.fullPhoto!.url
        let original = try Data(contentsOf: local)
        precondition(original.count == 16)
        let output = hdRoot.appendingPathComponent("test-downloads/photo-7.JPG")
        precondition(!FileManager.default.fileExists(atPath: output.path))
        hd.toggle(hd.items[0]); hd.downloadSelection()
        await waitFor("reuse original") { hd.downloadProgress == 1 && hd.phase == .ready }
        let copy = try Data(contentsOf: output)
        precondition(copy == original)
        hd.disconnect()
        await waitFor("HD cleanup") { !hd.hasLiveProcess && !FileManager.default.fileExists(atPath: local.path) }

        let stalled = GalleryController(demo: false, storageURL: root.appendingPathComponent("stalled"),
                                        testWorker: worker, testScenario: "stall")
        stalled.connectAndLoad()
        await waitFor("stall fixture ready") { stalled.phase == .ready }
        stalled.toggle(stalled.items[0]); stalled.downloadSelection()
        await waitFor("partial transfer") { stalled.downloadProgress > 0 }
        stalled.disconnect()
        await waitFor("cancel active transfer") { !stalled.hasLiveProcess }
        precondition(stalled.phase == .offline && !stalled.isConnected)
        let partialFiles = try FileManager.default.contentsOfDirectory(
            at: root.appendingPathComponent("stalled/test-downloads"), includingPropertiesForKeys: nil)
        precondition(!partialFiles.isEmpty && partialFiles.allSatisfy { $0.pathExtension == "partial" })

        let changed = GalleryController(demo: false, storageURL: root.appendingPathComponent("changed"),
                                        testWorker: worker, testScenario: "changed")
        changed.connectAndLoad()
        await waitFor("changed-card previews") { changed.phase == .ready }
        changed.toggle(changed.items[0]); changed.downloadSelection()
        await waitFor("stale identity rejection") { !changed.hasLiveProcess }
        precondition(changed.phase == .error && changed.selected.isEmpty)

        let emptyController = GalleryController(demo: false, storageURL: root.appendingPathComponent("empty"),
                                                testWorker: worker, testScenario: "empty")
        emptyController.connectAndLoad()
        await waitFor("empty card") { emptyController.phase == .ready }
        precondition(emptyController.items.isEmpty && emptyController.isConnected)
        emptyController.disconnect()
        await waitFor("empty shutdown") { !emptyController.hasLiveProcess }
        print("PASS: scheduler, stream framing, persistent IPC, cache, selection, transfers, cancellation, generations, empty card")
    }
}
