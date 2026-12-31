import CoreGraphics
import Foundation
import ImageIO

private extension JournalLocal {
    func pendingCount() throws -> String? { try database().one("SELECT count(*) FROM pending") }

    func importEntry(_ row: JournalRecord) throws {
        let db = try database()
        try db.transaction { _ = try append(db, row, local: false) }
    }
}

/// Synthetic data only. Every service in this suite receives a local loader.
@main
struct JournalLinkPreviewTests {
    typealias Service = JournalLinkPreviews

    static func check(_ condition: Bool, line: UInt = #line) {
        precondition(condition, "Unexpected preview result", line: line)
    }

    static func main() async throws {
        let first = URL(string: "https://www.example.org/sunrise")!
        let next = URL(string: "https://www.example.org/tides")!
        let blocked = [
            "http://www.example.org", "file:///tmp/link", "https://me:pass@example.org",
            "https://localhost/path", "https://server.local/", "https://intranet.example.org",
            "https://127.0.0.1", "https://[::1]", "https://2130706433", "https://127.0.0.1.nip.io",
            "https://www.example.org:443", "https://www.example.org/a?code=test",
            "https://www.example.org/a#secret", "https://www.example.org/%73hare/a",
            "https://docs.google.com/document/d/test", "https://team.sharepoint.com/public",
            "https://sso.example.org/start", "https://host.localdomain", "https://www.example.org/reset-password/secret",
            "https://storage.googleapis.com/example/collection", "https://lnkd.in/redirect",
            "https://www.example.org/report.PDF", "https://www.example.org/share/test",
            "https://www.example.org/0cb700eb-a00d-4f36-abd1-8b33b290d016",
            "https://www.example.org/" + String(repeating: "ab/", count: 720)
        ]
        for raw in blocked {
            check(!Service.eligible(URL(string: raw)!))
            check(Service.candidates(in: raw).isEmpty)
        }
        let message = """
        ```swift
        https://www.example.org/fenced
        ```
        `https://www.example.org/literal` [Morning view](\(first))
        \(first), and <\(next)>.
            https://www.example.org/indented
        """
        check(Service.candidates(in: message) == [first, next])
        check(Service.candidates(in: "![A private image](\(next)) [Read more](\(first))") == [first])
        check(Service.candidates(in: String(repeating: " ", count: 32_740) + first.absoluteString).isEmpty)
        check(Service.candidates(in: (0...7).map { "\(first)/\($0)" }.joined(separator: " ")).count == 4)

        let canvas = CGContext(data: nil, width: 1024, height: 512, bitsPerComponent: 8, bytesPerRow: 0,
                               space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        canvas.setFillColor(red: 0.2, green: 0.4, blue: 0.6, alpha: 1)
        canvas.fill(CGRect(x: 0, y: 0, width: 1024, height: 512))
        let source = try JournalAttachment.jpeg(canvas.makeImage()!, quality: 0.9)
        let jpeg = Service.thumbnail(source)!
        let photo = try JournalAttachment.photo(jpeg, name: "test.jpg", modified: nil)
        check(photo.type == "image/jpeg" && photo.dimensions?.width == 384 && photo.dimensions?.height == 192)
        check(Service.thumbnail(Data("not an image".utf8)) == nil)

        let fm = FileManager.default
        let root = fm.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try fm.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: root) }
        let store = JournalLocal(home: root.appending(path: "personal", directoryHint: .isDirectory))
        let sample = JournalLocal(home: root.appending(path: "sample", directoryHint: .isDirectory), sampleOnly: true)
        let loader: Service.Loader = { url in
            JournalLinkPreview(url: url, title: " Morning\n\u{202E} light ", thumbnail: url == first ? jpeg : nil)
        }
        let service = Service(store: store, loader: loader)
        let cachedOnly = Service(store: store, loader: { _ in fatalError("Unexpected request") })
        let demo = Service(store: sample, loader: loader)
        check(await cachedOnly.cached(first) == nil)
        check(await cachedOnly.fetch(URL(string: blocked[0])!) == nil)
        let card = await service.fetch(first)
        check(card == JournalLinkPreview(url: first, title: "Morning light", thumbnail: jpeg))
        check(await cachedOnly.cached(first) == card)
        check(await cachedOnly.fetch(first) == card)
        check(await demo.cached(first) == nil)
        check(await demo.fetch(first) == card)
        await service.forget(first)
        check(await cachedOnly.cached(first) == nil)
        check(await demo.cached(first) == card)
        let mismatch = Service(store: store, loader: { _ in card })
        check(await mismatch.fetch(next) == nil)
        check(await cachedOnly.cached(next) == nil)

        // Even a loader which returns a late success must not resurrect a hidden card.
        for action in 0...2 {
            let (started, signal) = AsyncStream<Void>.makeStream()
            let (blocked, release) = AsyncStream<Void>.makeStream()
            let delayed = Service(store: store) { url in
                if url == first {
                    signal.yield(())
                    for await _ in blocked { break }
                }
                return await loader(url)
            }
            let pending = Task { await delayed.fetch(first) }
            for await _ in started { break }
            switch action {
            case 0: await delayed.forget(first)
            case 1: pending.cancel()
            default: check(await delayed.fetch(next) != nil)
            }
            release.finish()
            check(await pending.value == nil)
            check(await cachedOnly.cached(first) == nil)
        }

        let folder = store.home.appending(path: "Web Previews", directoryHint: .isDirectory)
        // An image timeout survives as a title. Reopening and scrolling
        // read only the cache. An explicit retry may fill in the image.
        let titleOnly = JournalLinkPreview(url: first, title: "Morning light", thumbnail: nil)
        let timedOut = Service(store: store) { _ in titleOnly }
        let offline = Service(store: store) { _ in nil }
        check(await timedOut.fetch(first) == titleOnly)
        check(await cachedOnly.cached(first) == titleOnly)
        check(await offline.fetch(first) == titleOnly)
        check(await service.fetch(first) == card)
        check(await cachedOnly.fetch(first) == card)
        let file = folder.appending(path: JournalPreviewChoice.show(first).key + ".preview")
        let broken = try PropertyListSerialization.data(
            fromPropertyList: ["title": titleOnly.title, "thumbnail": Data([1, 2, 3])] as [String: Any],
            format: .binary, options: 0)
        try broken.write(to: file)
        check(await cachedOnly.cached(first) == titleOnly)
        check(await offline.fetch(first) == titleOnly)
        check(await service.fetch(first) == card)
        check(await cachedOnly.cached(first) == card)

        // Forgetting a partial preview while an offline retry is suspended
        // invalidates the fallback too, including across cache readers.
        try broken.write(to: file)
        let (retryStarted, signalRetry) = AsyncStream<Void>.makeStream()
        let (onHold, resumeRetry) = AsyncStream<Void>.makeStream()
        let late = Service(store: store) { _ in
            signalRetry.yield(())
            for await _ in onHold { break }
            return nil
        }
        let retry = Task { await late.fetch(first) }
        for await _ in retryStarted { break }
        await service.forget(first)
        resumeRetry.finish()
        check(await retry.value == nil)
        check(await cachedOnly.cached(first) == nil)

        for i in 0...65 { check(await service.fetch(first.appending(path: String(i))) != nil) }
        let files = try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        check(files.count == 64 && files.allSatisfy { $0.deletingPathExtension().lastPathComponent.count == 64 })
        check(!fm.fileExists(atPath: store.home.appending(path: "entries.sqlite").path))
        // Force an atomic write error without filling the test machine's disk.
        let collision = first.appending(path: "collision")
        let occupied = folder.appending(path: JournalPreviewChoice.show(collision).key + ".preview")
        try fm.createDirectory(at: occupied, withIntermediateDirectories: false)
        check(await service.fetch(collision) != nil)
        check(files.allSatisfy { fm.fileExists(atPath: $0.path) })
        try fm.removeItem(at: occupied)
        let key = JournalFile.hash(Data(first.absoluteString.utf8)) + ".preview"
        try Data([1, 2, 3]).write(to: folder.appending(path: key))
        check(await cachedOnly.cached(first) == nil)
        check(await service.fetch(first) == card)
        check(await cachedOnly.cached(first) == card)

        // A cached link is not permission to show every occurrence of it.
        let draft = JournalDraft(body: JournalBody(kind: .text, text: message), preview: .show(next))
        try await store.save(draft, replacing: nil)
        let reopened = JournalLocal(home: store.home)
        check(try await reopened.draft(draft.key) == draft)
        let sent = try await reopened.send(draft, replacing: draft.token)
        check(sent.previewURL == next && journalSameText(sent.body.text, message))
        check(try await store.head(sent.id)?.previewURL == next)
        check(try await store.page().first?.previewURL == next)
        let wire = try JSONEncoder().encode(sent.event)
        check(!String(decoding: wire, as: UTF8.self).contains("\"preview\""))
        let same = try await store.send(JournalDraft(body: draft.body), replacing: nil)
        check(same.preview == nil && same.previewURL == nil)
        let imported = UUID().uuidString
        let historical = JournalRecord(v: 1, id: imported, message: imported, actor: sent.event.actor,
            clock: 1, parents: [], createdAt: 0, editedAt: 0, offset: 0,
            source: .init(type: "telegram", key: String(repeating: "a", count: 64)), body: draft.body)
        try await store.importEntry(historical)
        check(try await store.head(historical.id)?.previewURL == nil)
        try await store.setPreview(.show(first), message: historical.message, revision: historical.id)
        check(try await reopened.head(historical.message)?.previewURL == first)
        try await store.setPreview(.hidden, message: historical.message, revision: historical.id)
        let hidden = try await reopened.head(historical.message)
        check(hidden?.preview == .hidden && hidden?.previewURL == nil)
        check(try await store.pendingCount() == "2")
        let edit = JournalDraft(body: JournalBody(kind: .text, text: "\(next)\n\(first)"),
                                parents: [sent.event.id], base: sent.id)
        let revised = try await store.send(edit, replacing: nil)
        check(revised.previewURL == next)
        do {
            try await store.setPreview(.hidden, message: sent.id, revision: sent.event.id)
            fatalError("A stale menu changed the preview of a revised message")
        } catch JournalProblem.changed {}
        check(try await reopened.head(sent.id)?.previewURL == next)
        let replacement = JournalDraft(body: JournalBody(kind: .text, text: first.absoluteString),
                                       parents: [revised.event.id], base: sent.id)
        let different = try await store.send(replacement, replacing: nil)
        check(different.previewURL == nil)
        let hiddenDraft = JournalDraft(body: draft.body, preview: .hidden)
        try await store.save(hiddenDraft, replacing: nil)
        check(try await reopened.draft(hiddenDraft.key)?.preview == .hidden)
        let suppressed = try await store.send(hiddenDraft, replacing: hiddenDraft.token)
        check(suppressed.preview == .hidden && suppressed.previewURL == nil)
        var following = JournalDraft(following: first.absoluteString, preview: .show(next))
        check(following.resumeFollowing() && following.preview == nil)
    }
}
