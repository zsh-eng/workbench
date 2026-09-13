import Foundation

@main
struct GalleryAppTests {
    @MainActor
    static func waitFor(_ description: String, _ condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(6)
        while !condition(), Date() < deadline { try? await Task.sleep(nanoseconds: 20_000_000) }
        precondition(condition(), "Timed out: \(description)")
    }

    @MainActor
    static func main() async throws {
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
        let worker = URL(fileURLWithPath: CommandLine.arguments[1])
        let controller = GalleryController(demo: false, storageURL: root, testWorker: worker)
        controller.connectAndLoad()
        await waitFor("incremental previews") { controller.phase == .ready && controller.items.allSatisfy(\.hasPreview) }
        precondition(controller.isConnected && controller.items.count == 2)
        precondition(controller.items.map(\.handle) == [7, 42])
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
        controller.selectAll(); precondition(controller.selected.isEmpty)
        let offline = GalleryController(demo: false, storageURL: root)
        await waitFor("cache commit") { controller.lastUpdated != nil }
        precondition(offline.items.count == 2 && offline.selectableCount == 0)

        controller.connectAndLoad()
        await waitFor("fresh generation") { controller.phase == .ready }
        precondition(controller.items.map(\.id) != originalIDs && controller.selected.isEmpty)
        controller.disconnect()
        await waitFor("second shutdown") { !controller.hasLiveProcess }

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
